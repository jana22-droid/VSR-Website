-- Stage 3, part 2: the tables of the later stages and their access rules (build context D11, C6, ROLE-4).
--
-- Every public table has row level security enabled and forced, a restrictive policy that requires
-- private.session_ok() (an unverified or ended login sees nothing), and at most one narrow permissive policy per
-- action. Visitors reach no table: they use the public functions at the end. Writes go through server functions
-- (DB-3); the only direct writes are the user's own presence row and the Master's forms and availability blocks.

-- 1. Tables ---------------------------------------------------------------------------------------------------------
create table public.presence (
  user_id     uuid primary key references public.profiles (user_id) on delete cascade,
  status      text not null default 'out' check (status in ('in', 'out')),
  show_public boolean not null default false,
  updated_at  timestamptz not null default now()
);

create table public.application_forms (
  kind       text primary key check (kind in ('phd', 'project', 'internship')),
  title      text not null check (char_length(title) between 1 and 120),
  intro      text not null default '' check (char_length(intro) <= 2000),
  fields     jsonb not null check (jsonb_typeof(fields) = 'array' and jsonb_array_length(fields) <= 40
                                   and pg_column_size(fields) <= 32768),   -- [{id,label,type,required,help,options,max}]
  open       boolean not null default true,
  updated_at timestamptz not null default now()
);

create table public.applications (
  id             uuid primary key default gen_random_uuid(),
  kind           text not null references public.application_forms (kind),
  applicant_name text not null check (char_length(applicant_name) between 1 and 120 and applicant_name !~ '[[:cntrl:]]'),
  programme_line text check (programme_line is null
                             or (char_length(programme_line) <= 200 and programme_line !~ '[[:cntrl:]]')),
  answers_enc    bytea check (answers_enc is null or octet_length(answers_enc) <= 32768),  -- AES-256-GCM (DB-5)
  answers_iv     bytea,
  key_version    smallint,
  status         text not null default 'new' check (status in ('new', 'mailed')),
  created_at     timestamptz not null default now(),
  mailed_at      timestamptz,
  constraint mailed_has_time check ((status = 'mailed') = (mailed_at is not null)),
  -- a waiting application is always stored encrypted, with a fresh 12-byte IV and its key version
  constraint new_is_encrypted check (status <> 'new' or (answers_enc is not null and answers_iv is not null
                                     and octet_length(answers_iv) = 12 and key_version is not null)),
  -- once mailed, the answers are gone (APP-5)
  constraint mailed_is_cleared check (status <> 'mailed' or (answers_enc is null and answers_iv is null))
);
create index applications_kind_idx on public.applications (kind);                  -- foreign key

create table public.availability_blocks (
  id        bigint generated always as identity primary key,
  starts_at timestamptz not null,
  ends_at   timestamptz not null,
  kind      text not null check (kind in ('blocked', 'open')),
  note      text check (note is null or (char_length(note) <= 200 and note !~ '[[:cntrl:]]')),
  constraint ends_after_start check (ends_at > starts_at)
);

create table public.appointments (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (char_length(name) between 1 and 120 and name !~ '[[:cntrl:]]'),
  email             text not null check (char_length(email) between 3 and 254
                                         and email ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$'),
  affiliation       text check (affiliation is null or (char_length(affiliation) <= 200 and affiliation !~ '[[:cntrl:]]')),
  purpose           text not null check (char_length(purpose) between 1 and 500),
  requested_at      timestamptz not null,
  scheduled_at      timestamptz,
  status            text not null default 'pending' check (status in
                      ('pending', 'approved', 'moved', 'declined', 'cancelled', 'done', 'no_show')),
  manage_token_hash bytea not null check (octet_length(manage_token_hash) = 32),   -- the email link carries the token
  pi_note           text check (pi_note is null or char_length(pi_note) <= 1000),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint booked_has_time check (status not in ('approved', 'moved') or scheduled_at is not null)
);
create unique index one_meeting_per_slot on public.appointments (scheduled_at) where status in ('approved', 'moved');
create unique index appointments_manage_token_idx on public.appointments (manage_token_hash);

create table public.publish_jobs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references public.profiles (user_id) on delete set null,
  summary    text not null check (char_length(summary) between 1 and 200 and summary !~ '[[:cntrl:]]'),
  paths      text[] not null check (cardinality(paths) between 1 and 60),
  commit_sha text check (commit_sha is null or commit_sha ~ '^[0-9a-f]{40}$'),
  status     text not null default 'committing' check (status in ('committing', 'building', 'live', 'failed')),
  error      text check (error is null or char_length(error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index publish_jobs_user_created_idx on public.publish_jobs (user_id, created_at);  -- foreign key

-- 2. Kept by the database -------------------------------------------------------------------------------------------
create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger application_forms_touch before update on public.application_forms
  for each row execute function private.touch_updated_at();
create trigger appointments_touch before update on public.appointments
  for each row execute function private.touch_updated_at();
create trigger publish_jobs_touch before update on public.publish_jobs
  for each row execute function private.touch_updated_at();

-- Presence: "since 10:42" is the time of the last switch. Changing only "show on website" keeps that time.
create function private.presence_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from old.status or new.show_public = old.show_public then
    new.updated_at := now();
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;
create trigger presence_before_update before update on public.presence
  for each row execute function private.presence_before_update();

-- Every login gets a presence row; the Master's is shown on the website by default (PRES-3).
create function private.profiles_after_insert() returns trigger
language plpgsql set search_path = '' as $$
begin
  insert into public.presence (user_id, show_public) values (new.user_id, new.role = 'master')
  on conflict (user_id) do nothing;
  return null;
end;
$$;
create trigger profiles_after_insert after insert on public.profiles
  for each row execute function private.profiles_after_insert();

revoke all on function private.touch_updated_at(), private.presence_before_update(),
  private.profiles_after_insert(), private.profiles_before_update(), private.audit_log_is_append_only()
  from public, anon, authenticated, service_role;

-- 3. Row level security: on and forced everywhere, deny by default ---------------------------------------------------
alter table public.profiles            enable row level security, force row level security;
alter table public.presence            enable row level security, force row level security;
alter table public.application_forms   enable row level security, force row level security;
alter table public.applications        enable row level security, force row level security;
alter table public.availability_blocks enable row level security, force row level security;
alter table public.appointments        enable row level security, force row level security;
alter table public.publish_jobs        enable row level security, force row level security;

-- Restrictive: a verified, unexpired session of an active login (TFA-4). Policies call helpers through
-- (select ...) so each runs once per query (DB-2).
create policy session_ok on public.profiles as restrictive for all to authenticated
  using ((select private.session_ok())) with check ((select private.session_ok()));
create policy session_ok on public.presence as restrictive for all to authenticated
  using ((select private.session_ok())) with check ((select private.session_ok()));
create policy session_ok on public.application_forms as restrictive for all to authenticated
  using ((select private.session_ok())) with check ((select private.session_ok()));
create policy session_ok on public.applications as restrictive for all to authenticated
  using ((select private.session_ok())) with check ((select private.session_ok()));
create policy session_ok on public.availability_blocks as restrictive for all to authenticated
  using ((select private.session_ok())) with check ((select private.session_ok()));
create policy session_ok on public.appointments as restrictive for all to authenticated
  using ((select private.session_ok())) with check ((select private.session_ok()));
create policy session_ok on public.publish_jobs as restrictive for all to authenticated
  using ((select private.session_ok())) with check ((select private.session_ok()));

-- profiles: a PhD reads their own row; the Submaster and the Master read all. Changes only through functions.
create policy read_own_or_admin on public.profiles for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));

-- presence: everyone reads and switches their own row only.
create policy read_own on public.presence for select to authenticated
  using (user_id = (select auth.uid()));
create policy switch_own on public.presence for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- application forms: the Master reads and writes. Visitors see open forms through open_form().
create policy master_only on public.application_forms for all to authenticated
  using ((select private.is_master())) with check ((select private.is_master()));

-- applications: the Master lists them; reading the answers and Mail me go through server functions (ROLE-4).
create policy master_lists on public.applications for select to authenticated
  using ((select private.is_master()));

-- availability: the Master reads and writes blocks (ROLE-4).
create policy master_only on public.availability_blocks for all to authenticated
  using ((select private.is_master())) with check ((select private.is_master()));

-- appointments: the Master reads; changes go through server functions (ROLE-4).
create policy master_reads on public.appointments for select to authenticated
  using ((select private.is_master()));

-- publish jobs: a PhD sees their own; the Submaster and the Master see all.
create policy read_own_or_admin on public.publish_jobs for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));

-- 4. Grants: exactly what the policies need --------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select on public.profiles to authenticated;
grant select on public.presence to authenticated;
grant update (status, show_public) on public.presence to authenticated;
grant select, insert, update, delete on public.application_forms to authenticated;
-- the encrypted answers are not part of the list
grant select (id, kind, applicant_name, programme_line, status, created_at, mailed_at) on public.applications
  to authenticated;
grant select, insert, update, delete on public.availability_blocks to authenticated;
-- the hash of the requester's private link is not part of the list
grant select (id, name, email, affiliation, purpose, requested_at, scheduled_at, status, pi_note, created_at,
              updated_at) on public.appointments to authenticated;
grant select on public.publish_jobs to authenticated;

-- 5. Functions ------------------------------------------------------------------------------------------------------
-- Public status dots (PRES-2, PRES-4): only logins that chose "show on website", only the member file (public
-- anyway) and the status. A status not switched since the last 19:00 IST counts as "out".
create function public.public_presence()
returns table (member_path text, is_master boolean, status text, since timestamptz)
language sql stable security definer set search_path = '' as $$
  with ist as (select (now() at time zone 'Asia/Kolkata') as t),
  cut as (
    select (case when ist.t::time >= time '19:00' then ist.t::date else ist.t::date - 1 end
            + time '19:00') at time zone 'Asia/Kolkata' as at
    from ist)
  select p.member_path,
         p.role = 'master',
         case when pr.status = 'in' and pr.updated_at >= cut.at then 'in' else 'out' end,
         case when pr.status = 'in' and pr.updated_at < cut.at then cut.at else pr.updated_at end
  from public.profiles p
  join public.presence pr on pr.user_id = p.user_id
  cross join cut
  where p.active and pr.show_public;
$$;

-- An open application form, for the public form page (APP-1).
create function public.open_form(p_kind text)
returns table (kind text, title text, intro text, fields jsonb)
language sql stable security definer set search_path = '' as $$
  select f.kind, f.title, f.intro, f.fields
  from public.application_forms f
  where f.kind = p_kind and f.open;
$$;

-- Red-dot counts for the Master (NOTE-1, NOTE-2). Runs as the caller, so the policies decide: anyone but a
-- verified Master gets no row.
create function public.badges()
returns table (new_applications integer, pending_appointments integer)
language sql stable security invoker set search_path = '' as $$
  select (select count(*) from public.applications a where a.status = 'new')::integer,
         (select count(*) from public.appointments ap where ap.status = 'pending')::integer
  where (select private.session_ok()) and (select private.is_master());
$$;

revoke all on function public.public_presence(), public.open_form(text), public.badges()
  from public, anon, authenticated;
grant execute on function public.public_presence(), public.open_form(text) to anon, authenticated;
grant execute on function public.badges() to authenticated;
