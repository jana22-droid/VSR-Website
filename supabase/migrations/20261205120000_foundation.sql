-- Stage 3, part 1: the security foundation (build context C3, C5, C6 and D11).
--
-- * Nothing is reachable unless a migration grants it (DB-1, DB-2).
-- * Roles live in public.profiles.role; there is exactly one Master and at most one Submaster (ROLE-1).
-- * The private schema holds the security tables and is never exposed through the Data API (DB-1).
-- * private.session_ok(): a verified, unexpired session of an active login (TFA-4). Every public table has a
--   restrictive policy that calls it (part 2).
-- * private.audit_log accepts inserts through private.audit() only, and no role can change or remove a row (DB-4).

-- 1. Deny by default ---------------------------------------------------------------------------------------------
-- New functions are not executable by everyone (PostgreSQL's built-in default), and new tables, sequences and
-- functions in public are not granted to anon and authenticated (Supabase's default). Every grant is explicit.
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated;

-- GraphQL stays off (DB-6). A no-op where the extension is not installed.
drop extension if exists pg_graphql;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated, service_role;

-- 2. Logins and roles (ROLE-1) ------------------------------------------------------------------------------------
create type public.member_role as enum ('master', 'submaster', 'phd');

create table public.profiles (                                    -- one row per login
  user_id      uuid primary key references auth.users (id) on delete cascade,
  role         public.member_role not null,
  member_path  text unique,                                       -- 'members/2022/Anshuman Bera.txt'; null = Master
  display_name text not null,
  initials     text not null,
  active       boolean not null default true,                     -- false = login ended
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint submaster_is_active check (role <> 'submaster' or active),
  constraint master_is_active check (role <> 'master' or active),  -- the Master's login cannot be ended (ACC-5)
  constraint only_master_has_no_member_file check ((role = 'master') = (member_path is null)),
  -- the server builds file paths from this column, so it must be a plain member file, never a path elsewhere
  constraint member_path_shape check (member_path ~ '^members/[0-9]{4}/[^/[:cntrl:]]+\.txt$'),
  constraint display_name_shape check (char_length(display_name) between 1 and 80 and display_name !~ '[[:cntrl:]]'),
  constraint initials_shape check (char_length(initials) between 1 and 3 and initials !~ '[[:cntrl:][:space:]]')
);
create unique index one_master on public.profiles (role) where role = 'master';
create unique index one_submaster on public.profiles (role) where role = 'submaster';

-- When a login ends, a Submaster role ends with it (ROLE-3); updated_at is kept by the database.
create function private.profiles_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not new.active and new.role = 'submaster' then
    new.role := 'phd';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger profiles_before_update before update on public.profiles
  for each row execute function private.profiles_before_update();

-- 3. Email check every 3 days (C5) --------------------------------------------------------------------------------
create table private.trusted_devices (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references public.profiles (user_id) on delete cascade,
  device_hash   bytea not null check (octet_length(device_hash) = 32),   -- sha-256 of the id in __Host-vsr_d
  label         text not null check (char_length(label) between 1 and 80 and label !~ '[[:cntrl:]]'),
  verified_at   timestamptz not null,
  trusted_until timestamptz not null,                                     -- 00:00 IST, start of day 4
  last_seen     timestamptz,
  revoked       boolean not null default false,
  unique (user_id, device_hash),
  constraint trusted_after_verified check (trusted_until > verified_at)
);

create table private.verified_sessions (
  session_id uuid primary key,                                            -- the token's session_id claim
  user_id    uuid not null references public.profiles (user_id) on delete cascade,
  until      timestamptz not null
);
create index verified_sessions_user_id_idx on private.verified_sessions (user_id);

create table private.second_factor_codes (
  user_id        uuid primary key references public.profiles (user_id) on delete cascade,
  code_hmac      bytea not null check (octet_length(code_hmac) = 32),     -- HMAC-SHA-256 with CODE_PEPPER
  expires_at     timestamptz not null,
  tries          smallint not null default 0 check (tries between 0 and 5),            -- 5 wrong tries, then it dies
  sent_in_window smallint not null default 1 check (sent_in_window between 1 and 3),   -- 3 codes per 15 minutes
  window_start   timestamptz not null default now()
);

create table private.sign_in_events (                                     -- kept 90 days (C12)
  id           bigint generated always as identity primary key,
  user_id      uuid,
  email_hash   bytea not null check (octet_length(email_hash) = 32),
  ok           boolean not null,
  ip_hash      bytea check (ip_hash is null or octet_length(ip_hash) = 32),
  device_label text check (device_label is null or (char_length(device_label) <= 80 and device_label !~ '[[:cntrl:]]')),
  at           timestamptz not null default now()
);
create index sign_in_events_user_at_idx on private.sign_in_events (user_id, at);
create index sign_in_events_email_at_idx on private.sign_in_events (email_hash, at);

-- 4. Settings ------------------------------------------------------------------------------------------------------
create table private.settings (
  key   text primary key check (key ~ '^[a-z_]{1,40}$'),
  value jsonb not null
);
insert into private.settings (key, value) values
  ('maintenance', '{"on": false, "message": ""}'),
  -- H2-9: Monday to Friday, 09:00-13:00 and 14:00-17:00 IST, 30-minute slots, 2 hours to 14 days ahead,
  -- at most 2 waiting requests per email
  ('booking', '{"days": [1, 2, 3, 4, 5], "start": "09:00", "lunch": ["13:00", "14:00"], "end": "17:00",
                "slot_min": 30, "horizon_days": 14, "min_notice_h": 2, "max_pending": 2}'),
  -- C12
  ('retention', '{"applications_unmailed_days": 120, "applications_reminder_days": 100,
                  "applications_mailed_days": 365, "appointments_after_meeting_days": 30,
                  "sign_in_events_days": 90, "trusted_devices_after_expiry_days": 30}');

-- 5. Helpers used by every policy (DB-2): security definer, empty search_path ---------------------------------------
-- session_ok() also requires Supabase Auth's own record of the sign-in (auth.sessions) to still exist and not be past
-- its end: signing out, "sign out everywhere" and removing a login delete that record, so the session stops counting
-- at once instead of when its 15-minute token runs out. If that record cannot be read, the check fails (closed).
create function private.session_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from private.verified_sessions v
    join public.profiles p on p.user_id = v.user_id
    join auth.sessions s on s.id = v.session_id and s.user_id = v.user_id
    where v.session_id = (auth.jwt() ->> 'session_id')::uuid
      and v.user_id = auth.uid()
      and v.until > now()
      and (s.not_after is null or s.not_after > now())
      and p.active);
$$;

create function private.my_role() returns public.member_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p where p.user_id = auth.uid() and p.active;
$$;

create function private.is_master() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() = 'master', false);
$$;

create function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() in ('master', 'submaster'), false);
$$;

-- Usage is granted for the helpers only; the private tables stay revoked.
revoke all on function private.session_ok(), private.my_role(), private.is_master(), private.is_admin()
  from public, anon, authenticated, service_role;
grant usage on schema private to authenticated;
grant execute on function private.session_ok(), private.my_role(), private.is_master(), private.is_admin()
  to authenticated;

-- 6. Append-only audit log (DB-4) -----------------------------------------------------------------------------------
create table private.audit_log (
  id         bigint generated always as identity primary key,
  actor      uuid,                                   -- no foreign key: entries outlive the login
  actor_role public.member_role,
  action     text not null check (action ~ '^[a-z][a-z0-9_.-]{0,63}$'),
  target     text check (target is null or (char_length(target) <= 300 and target !~ '[[:cntrl:]]')),
  details    jsonb check (details is null or pg_column_size(details) <= 8192),
  at         timestamptz not null default now()
);

-- Triggers stop every role, also the table's owner and the server functions' role. Removing entries older than
-- two years needs a reviewed migration that switches the trigger off for that one statement (docs/DATABASE.md).
create function private.audit_log_is_append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'private.audit_log is append-only: % is not allowed', tg_op using errcode = '42501';
end;
$$;
create trigger audit_log_no_update_or_delete before update or delete on private.audit_log
  for each row execute function private.audit_log_is_append_only();
create trigger audit_log_no_truncate before truncate on private.audit_log
  for each statement execute function private.audit_log_is_append_only();

-- The one way in. Someone signed in is always recorded as themselves; p_actor is used only by server functions,
-- which run without a signed-in user.
create function private.audit(p_action text, p_target text default null, p_details jsonb default null,
                              p_actor uuid default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := coalesce(auth.uid(), p_actor);
  v_id    bigint;
begin
  insert into private.audit_log (actor, actor_role, action, target, details)
  values (v_actor, (select p.role from public.profiles p where p.user_id = v_actor), p_action, p_target, p_details)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on private.audit_log from public, anon, authenticated, service_role;
revoke update, delete, truncate on private.audit_log from postgres;
grant select on private.audit_log to service_role;                    -- weekly summary and Recent changes
revoke all on function private.audit(text, text, jsonb, uuid) from public, anon, authenticated, service_role;
grant usage on schema private to service_role;
grant execute on function private.audit(text, text, jsonb, uuid) to service_role;

-- 7. The private tables: no role but the owner (and server functions where a later stage grants it) -----------------
revoke all on all tables in schema private from public, anon, authenticated;
revoke all on all sequences in schema private from public, anon, authenticated;
revoke all on private.trusted_devices, private.verified_sessions, private.second_factor_codes,
              private.sign_in_events, private.settings from service_role;
alter table private.trusted_devices     enable row level security, force row level security;
alter table private.verified_sessions   enable row level security, force row level security;
alter table private.second_factor_codes enable row level security, force row level security;
alter table private.sign_in_events      enable row level security, force row level security;
alter table private.settings            enable row level security, force row level security;
alter table private.audit_log           enable row level security, force row level security;
-- Written down, so the rule is visible: nobody reads or writes these tables directly. The owner (the migrations and
-- the security definer helpers) is exempt from row level security; later stages grant server functions what they need.
create policy no_direct_access on private.trusted_devices     as restrictive for all to public using (false) with check (false);
create policy no_direct_access on private.verified_sessions   as restrictive for all to public using (false) with check (false);
create policy no_direct_access on private.second_factor_codes as restrictive for all to public using (false) with check (false);
create policy no_direct_access on private.sign_in_events      as restrictive for all to public using (false) with check (false);
create policy no_direct_access on private.settings            as restrictive for all to public using (false) with check (false);
create policy no_direct_access on private.audit_log           as restrictive for all to public using (false) with check (false);
