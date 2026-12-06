-- Stage 4: sign-in through the gatekeeper (build context C4), the email check every 3 days (C5) and the limits on
-- sign-in attempts (SES-6).
--
-- * The server functions (supabase/functions/second-factor and account) call the srv_* functions below with the
--   secret key (role service_role). Nobody else may call them: not visitors, not signed-in users.
-- * A signed-in user reaches me(), dashboard() and forget_browser() with their own token, through the gatekeeper.
--   dashboard() and forget_browser() first require a session that passed the email check (session_ok()).
-- * Changing or resetting a password ends the trust of every browser of that login (TFA-1), in the database itself,
--   whichever way the password was changed.
-- * Times of day are India time (Asia/Kolkata). Trust lasts until 00:00 at the start of the 4th day (TFA-2): a code
--   accepted on Monday, at any time, is asked for again on Thursday.

-- 1. Changes to the Stage 3 tables --------------------------------------------------------------------------------
-- What an attempt was for, and "ok" stays empty while it is under way (it counts as a failure until it ends, so
-- many attempts sent at the same moment cannot slip past the limits). "bot": the bot check (Turnstile) refused it, so
-- no password was checked; it counts towards the limit per network address only, never against the login, so a robot
-- that cannot pass the check cannot pause someone's signing in.
alter table private.sign_in_events
  add column kind text not null default 'sign_in' check (kind in ('sign_in', 'step_up', 'reset', 'bot')),
  alter column ok drop not null;
create index sign_in_events_ip_at_idx on private.sign_in_events (ip_hash, at);

-- A code belongs to the session that asked for it: it cannot verify any other session. The browser it was sent for
-- is kept with it for the record; the browser trusted on acceptance is the one that types the code.
alter table private.second_factor_codes
  add column session_id  uuid not null,
  add column device_hash bytea not null check (octet_length(device_hash) = 32);

-- The browser a verified session runs in, so "Forget this browser" also ends that browser's verified sessions.
alter table private.verified_sessions
  add column device_hash bytea check (device_hash is null or octet_length(device_hash) = 32);

-- Per sign-in address: the 15-minute pause after 5 failed attempts, and the day the "many failed sign-ins"
-- notice went out (C11: more than 10 in a day). The address is stored only as a keyed hash.
create table private.sign_in_guard (
  email_hash   bytea primary key check (octet_length(email_hash) = 32),
  locked_until timestamptz,
  alerted_on   date
);
revoke all on private.sign_in_guard from public, anon, authenticated, service_role;
alter table private.sign_in_guard enable row level security, force row level security;
create policy no_direct_access on private.sign_in_guard as restrictive for all to public using (false) with check (false);

-- 2. Small helpers ----------------------------------------------------------------------------------------------------
-- 00:00 India time on the day of the given moment.
create function private.ist_day_start(p_at timestamptz) returns timestamptz
language sql immutable set search_path = '' as $$
  select date_trunc('day', p_at at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
$$;

-- How long a browser stays trusted after a code accepted at p_at: until 00:00 India time at the start of the 4th day.
create function private.trust_until(p_at timestamptz) returns timestamptz
language sql immutable set search_path = '' as $$
  select (date_trunc('day', p_at at time zone 'Asia/Kolkata') + interval '3 days') at time zone 'Asia/Kolkata';
$$;

-- Is this sign-in still alive (Supabase Auth's own record of it) and its login active?
create function private.live_session(p_user uuid, p_session uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.sessions s join public.profiles p on p.user_id = s.user_id
    where s.id = p_session and s.user_id = p_user and p.active
      and (s.not_after is null or s.not_after > now()));
$$;

-- One request at a time per address, per network address and per login (two-number advisory locks, released at the
-- end of the transaction).
create function private.serialise(p_space integer, p_key text) returns void
language sql volatile set search_path = '' as $$
  select pg_advisory_xact_lock(p_space, hashtext(p_key));
$$;

-- 3. Attempts and their limits (SES-6) -------------------------------------------------------------------------------
-- Before Supabase Auth is asked: refuses while the maintenance switch is on, after 20 attempts from one network address
-- in an hour, during the 15-minute pause of an address, and after 3 reset emails to one address in an hour.
-- Otherwise records the attempt (still open) and returns its number.
create function public.srv_attempt_begin(p_kind text, p_email_hash bytea, p_ip_hash bytea) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_maint jsonb;
  v_n     integer;
  v_first timestamptz;
  v_until timestamptz;
  v_id    bigint;
begin
  if p_kind is null or p_kind not in ('sign_in', 'step_up', 'reset') then
    raise exception 'unknown kind of attempt' using errcode = '22023';
  end if;
  if octet_length(p_email_hash) is distinct from 32 or octet_length(p_ip_hash) is distinct from 32 then
    raise exception 'hashes must be 32 bytes' using errcode = '22023';
  end if;
  perform private.serialise(41001, encode(p_email_hash, 'hex'));
  perform private.serialise(41002, encode(p_ip_hash, 'hex'));

  select value into v_maint from private.settings where key = 'maintenance';
  if coalesce((v_maint ->> 'on')::boolean, false) then
    return jsonb_build_object('ok', false, 'reason', 'maintenance', 'message', coalesce(v_maint ->> 'message', ''));
  end if;

  select count(*), min(at) into v_n, v_first from private.sign_in_events
  where ip_hash = p_ip_hash and at > now() - interval '1 hour';
  if v_n >= 20 then
    return jsonb_build_object('ok', false, 'reason', 'busy',
      'wait', greatest(1, ceil(extract(epoch from v_first + interval '1 hour' - now())))::integer);
  end if;

  select locked_until into v_until from private.sign_in_guard where email_hash = p_email_hash;
  if v_until > now() then
    return jsonb_build_object('ok', false, 'reason', 'locked',
      'wait', greatest(1, ceil(extract(epoch from v_until - now())))::integer);
  end if;

  if p_kind = 'reset' then
    select count(*), min(at) into v_n, v_first from private.sign_in_events
    where email_hash = p_email_hash and kind = 'reset' and at > now() - interval '1 hour';
    if v_n >= 3 then
      return jsonb_build_object('ok', false, 'reason', 'busy',
        'wait', greatest(1, ceil(extract(epoch from v_first + interval '1 hour' - now())))::integer);
    end if;
  else
    -- failed and unfinished password attempts since the last pause (or in the last 15 minutes)
    select count(*), min(at) into v_n, v_first from private.sign_in_events
    where email_hash = p_email_hash and kind in ('sign_in', 'step_up') and ok is distinct from true
      and at > greatest(now() - interval '15 minutes', coalesce(v_until, '-infinity'));
    if v_n >= 5 then
      return jsonb_build_object('ok', false, 'reason', 'locked',
        'wait', greatest(1, ceil(extract(epoch from v_first + interval '15 minutes' - now())))::integer);
    end if;
  end if;

  insert into private.sign_in_events (kind, email_hash, ip_hash, ok) values (p_kind, p_email_hash, p_ip_hash, null)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'attempt', v_id);
end;
$$;

-- After a wrong password (or a refused bot check): closes the attempt as failed. The 5th failure within 15 minutes
-- starts a 15-minute pause; the 10th in a day (India time) is reported once. "notify" says whether the address
-- belongs to an active login, so the server function only ever writes to real login holders.
create function public.srv_attempt_failed(p_attempt bigint, p_email text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_hash   bytea;
  v_kind   text;
  v_until  timestamptz;
  v_alert  date;
  v_n      integer;
  v_locked boolean := false;
  v_alerted boolean := false;
  v_known  boolean;
begin
  select email_hash, kind into v_hash, v_kind from private.sign_in_events where id = p_attempt and ok is null;
  if not found then
    raise exception 'no open attempt %', p_attempt using errcode = '22023';
  end if;
  perform private.serialise(41001, encode(v_hash, 'hex'));
  update private.sign_in_events set ok = false where id = p_attempt;
  if v_kind = 'reset' then
    return jsonb_build_object('locked', false, 'alert', false, 'notify', false);
  end if;

  select locked_until, alerted_on into v_until, v_alert from private.sign_in_guard where email_hash = v_hash;
  select count(*) into v_n from private.sign_in_events
  where email_hash = v_hash and kind in ('sign_in', 'step_up') and ok = false
    and at > greatest(now() - interval '15 minutes', coalesce(v_until, '-infinity'));
  if v_n >= 5 and not coalesce(v_until > now(), false) then
    v_locked := true;
    insert into private.sign_in_guard (email_hash, locked_until) values (v_hash, now() + interval '15 minutes')
    on conflict (email_hash) do update set locked_until = excluded.locked_until;
  end if;

  select count(*) into v_n from private.sign_in_events
  where email_hash = v_hash and kind in ('sign_in', 'step_up') and ok = false
    and at >= private.ist_day_start(now());
  if v_n > 10 and v_alert is distinct from (now() at time zone 'Asia/Kolkata')::date then
    v_alerted := true;
    insert into private.sign_in_guard (email_hash, alerted_on) values (v_hash, (now() at time zone 'Asia/Kolkata')::date)
    on conflict (email_hash) do update set alerted_on = excluded.alerted_on;
  end if;

  select exists (select 1 from auth.users u join public.profiles p on p.user_id = u.id
                 where lower(u.email) = lower(p_email) and p.active)
  into v_known;
  return jsonb_build_object('locked', v_locked, 'alert', v_alerted, 'notify', (v_locked or v_alerted) and v_known);
end;
$$;

-- A finished attempt that is not a password failure: a reset email sent, or a step-up that worked.
create function public.srv_attempt_done(p_attempt bigint, p_user uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update private.sign_in_events set ok = true, user_id = p_user where id = p_attempt and ok is null and kind <> 'sign_in';
  if not found then
    raise exception 'no open attempt %', p_attempt using errcode = '22023';
  end if;
end;
$$;

-- The bot check refused the attempt (Supabase Auth checked no password): it stays counted for its network address.
create function public.srv_attempt_refused(p_attempt bigint) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update private.sign_in_events set kind = 'bot', ok = false where id = p_attempt and ok is null;
  if not found then
    raise exception 'no open attempt %', p_attempt using errcode = '22023';
  end if;
end;
$$;

-- 4. After a correct password: is an email code needed (TFA-1)? -------------------------------------------------------
-- state "gone": the login was ended (or the sign-in no longer exists): the gatekeeper signs it out again and answers
--               exactly as for a wrong password (AUTH-4);
-- state "code": a code is needed, with the reason: new (browser not trusted), expired (trust ran out or was ended by a
--               password change, "sign out everywhere" or "Forget this browser"), or many (6th sign-in today);
-- state "ok":   a trusted browser: the session counts as verified until the browser's trust ends.
create function public.srv_after_password(p_attempt bigint, p_user uuid, p_session uuid, p_device_hash bytea)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_n      integer;
  v_device private.trusted_devices;
begin
  if octet_length(p_device_hash) is distinct from 32 then
    raise exception 'device hash must be 32 bytes' using errcode = '22023';
  end if;
  update private.sign_in_events set ok = true, user_id = p_user
  where id = p_attempt and ok is null and kind = 'sign_in';
  if not found then
    raise exception 'no open sign-in attempt %', p_attempt using errcode = '22023';
  end if;
  if not private.live_session(p_user, p_session) then
    return jsonb_build_object('state', 'gone');
  end if;

  select count(*) into v_n from private.sign_in_events
  where user_id = p_user and kind = 'sign_in' and ok and at >= private.ist_day_start(now());
  if v_n >= 6 then
    return jsonb_build_object('state', 'code', 'reason', 'many');
  end if;

  select * into v_device from private.trusted_devices where user_id = p_user and device_hash = p_device_hash;
  if not found then
    return jsonb_build_object('state', 'code', 'reason', 'new');
  end if;
  if v_device.revoked or v_device.trusted_until <= now() then
    return jsonb_build_object('state', 'code', 'reason', 'expired');
  end if;

  insert into private.verified_sessions (session_id, user_id, until, device_hash)
  values (p_session, p_user, v_device.trusted_until, p_device_hash)
  on conflict (session_id) do update set until = excluded.until, device_hash = excluded.device_hash
    where private.verified_sessions.user_id = excluded.user_id;
  update private.trusted_devices set last_seen = now() where id = v_device.id;
  return jsonb_build_object('state', 'ok', 'until', v_device.trusted_until);
end;
$$;

-- 5. The email code (TFA-3) ----------------------------------------------------------------------------------------
-- Stores a new code (only its HMAC) for this session and browser: valid 10 minutes, at most 3 per 15 minutes per login.
-- A new code replaces the previous one.
create function public.srv_code_store(p_user uuid, p_session uuid, p_device_hash bytea, p_code_hmac bytea)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_code private.second_factor_codes;
  v_busy boolean;
begin
  if octet_length(p_device_hash) is distinct from 32 or octet_length(p_code_hmac) is distinct from 32 then
    raise exception 'hashes must be 32 bytes' using errcode = '22023';
  end if;
  perform private.serialise(41003, p_user::text);
  if not private.live_session(p_user, p_session) then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  if exists (select 1 from private.verified_sessions where session_id = p_session and user_id = p_user and until > now()) then
    return jsonb_build_object('ok', false, 'reason', 'verified');
  end if;
  select * into v_code from private.second_factor_codes where user_id = p_user;
  v_busy := found and v_code.window_start > now() - interval '15 minutes';
  if v_busy and v_code.sent_in_window >= 3 then
    return jsonb_build_object('ok', false, 'reason', 'wait',
      'wait', greatest(1, ceil(extract(epoch from v_code.window_start + interval '15 minutes' - now())))::integer);
  end if;
  insert into private.second_factor_codes
    (user_id, code_hmac, expires_at, tries, sent_in_window, window_start, session_id, device_hash)
  values (p_user, p_code_hmac, now() + interval '10 minutes', 0, 1, now(), p_session, p_device_hash)
  on conflict (user_id) do update set
    code_hmac = excluded.code_hmac, expires_at = excluded.expires_at, tries = 0,
    session_id = excluded.session_id, device_hash = excluded.device_hash,
    sent_in_window = case when v_busy then private.second_factor_codes.sent_in_window + 1 else 1 end,
    window_start = case when v_busy then private.second_factor_codes.window_start else now() end;
  return jsonb_build_object('ok', true, 'expires', now() + interval '10 minutes');
end;
$$;

-- Hands the stored HMAC to the server function, which compares it in constant time, and counts the try first: at
-- most 5 tries per code, even when many are sent at the same moment.
create function public.srv_code_take(p_user uuid, p_session uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_code private.second_factor_codes;
begin
  perform private.serialise(41003, p_user::text);
  if not private.live_session(p_user, p_session) then
    return jsonb_build_object('state', 'gone');
  end if;
  select * into v_code from private.second_factor_codes where user_id = p_user;
  if not found or v_code.session_id <> p_session then
    return jsonb_build_object('state', 'none');
  end if;
  if v_code.expires_at <= now() then
    return jsonb_build_object('state', 'expired');
  end if;
  if v_code.tries >= 5 then
    return jsonb_build_object('state', 'dead');
  end if;
  update private.second_factor_codes set tries = tries + 1 where user_id = p_user;
  return jsonb_build_object('state', 'check', 'hmac', encode(v_code.code_hmac, 'hex'), 'left', 4 - v_code.tries);
end;
$$;

-- The code was right: the code is used up, this browser is trusted until 00:00 India time at the start of the 4th day,
-- and this session counts as verified until then (TFA-2, TFA-4). The server function has already compared the code in
-- constant time; the database checks the HMAC again, so no code means no trust even if that comparison were skipped.
create function public.srv_code_accept(p_user uuid, p_session uuid, p_device_hash bytea, p_label text,
                                       p_code_hmac bytea) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_until timestamptz := private.trust_until(now());
begin
  if octet_length(p_device_hash) is distinct from 32 then
    raise exception 'device hash must be 32 bytes' using errcode = '22023';
  end if;
  perform private.serialise(41003, p_user::text);
  if not private.live_session(p_user, p_session) then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  delete from private.second_factor_codes
  where user_id = p_user and session_id = p_session and code_hmac = p_code_hmac and expires_at > now() and tries <= 5;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'none');
  end if;
  insert into private.trusted_devices (user_id, device_hash, label, verified_at, trusted_until, last_seen, revoked)
  values (p_user, p_device_hash, p_label, now(), v_until, now(), false)
  on conflict (user_id, device_hash) do update set
    label = excluded.label, verified_at = excluded.verified_at, trusted_until = excluded.trusted_until,
    last_seen = excluded.last_seen, revoked = false;
  insert into private.verified_sessions (session_id, user_id, until, device_hash)
  values (p_session, p_user, v_until, p_device_hash)
  on conflict (session_id) do update set until = excluded.until, device_hash = excluded.device_hash
    where private.verified_sessions.user_id = excluded.user_id;
  delete from private.verified_sessions where user_id = p_user and until <= now();   -- tidy old ones
  return jsonb_build_object('ok', true, 'until', v_until);
end;
$$;

-- 6. Sign out everywhere (SES-5) -------------------------------------------------------------------------------------
-- Only from a verified session (so a password alone cannot do it). Ends the trust of every browser and every verified
-- session of the login; the server function then ends the sign-ins themselves in Supabase Auth and sends the notice.
create function public.srv_sign_out_everywhere(p_user uuid, p_session uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.serialise(41003, p_user::text);
  if not private.live_session(p_user, p_session)
     or not exists (select 1 from private.verified_sessions
                    where session_id = p_session and user_id = p_user and until > now()) then
    return jsonb_build_object('ok', false, 'reason', 'not_verified');
  end if;
  update private.trusted_devices set revoked = true where user_id = p_user;
  delete from private.verified_sessions where user_id = p_user;
  delete from private.second_factor_codes where user_id = p_user;
  perform private.audit('account.sign_out_everywhere', null, null, p_user);
  return jsonb_build_object('ok', true);
end;
$$;

-- 7. For the signed-in user (through the gatekeeper, with their own token) -------------------------------------------
-- Where this session stands: "gone" (signed out, ended login), "code" (the email check is needed) or "ok" (with the
-- profile). Before the email check it tells nothing about the account (TFA-4).
create function public.me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case
    when s.id is null or p.user_id is null then jsonb_build_object('state', 'gone')
    when v.until is null or v.until <= now() then jsonb_build_object('state', 'code')
    else jsonb_build_object('state', 'ok', 'role', p.role, 'name', p.display_name, 'initials', p.initials,
                            'member', p.member_path, 'until', v.until)
  end
  from (select auth.uid() as uid, (auth.jwt() ->> 'session_id')::uuid as sid) j
  left join auth.sessions s on s.id = j.sid and s.user_id = j.uid and (s.not_after is null or s.not_after > now())
  left join public.profiles p on p.user_id = j.uid and p.active
  left join private.verified_sessions v on v.session_id = j.sid and v.user_id = j.uid;
$$;

-- Everything the Profile page shows in one call (DASH-4). Stage 4: the Account & security tile (the trusted browsers,
-- TFA-5). p_device is the SHA-256 (hex) of this browser's id, to mark "this browser".
create function public.dashboard(p_device text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_device bytea;
begin
  if not private.session_ok() then
    raise exception 'the email check is needed' using errcode = '42501';
  end if;
  if p_device is not null and p_device ~ '^[0-9a-f]{64}$' then
    v_device := decode(p_device, 'hex');
  end if;
  return jsonb_build_object('account', jsonb_build_object('browsers', coalesce((
    select jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'until', d.trusted_until,
                                        'seen', d.last_seen, 'current', coalesce(d.device_hash = v_device, false))
                     order by coalesce(d.device_hash = v_device, false) desc, d.last_seen desc nulls last)
    from private.trusted_devices d
    where d.user_id = auth.uid() and not d.revoked and d.trusted_until > now()), '[]'::jsonb)));
end;
$$;

-- "Forget this browser" (TFA-5): it is no longer trusted, and its verified sessions end, so it needs a new email code.
create function public.forget_browser(p_id bigint) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_device bytea;
begin
  if not private.session_ok() then
    raise exception 'the email check is needed' using errcode = '42501';
  end if;
  update private.trusted_devices set revoked = true
  where id = p_id and user_id = auth.uid() and not revoked
  returning device_hash into v_device;
  if not found then
    return false;
  end if;
  delete from private.verified_sessions where user_id = auth.uid() and device_hash = v_device;
  perform private.audit('account.forget_browser', null, null, auth.uid());
  return true;
end;
$$;

-- 8. A new password ends every browser's trust (TFA-1), however it was changed ---------------------------------------
create function private.password_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update private.trusted_devices set revoked = true where user_id = new.id;
  delete from private.verified_sessions where user_id = new.id;
  delete from private.second_factor_codes where user_id = new.id;
  return null;
end;
$$;
create trigger vsr_password_changed after update of encrypted_password on auth.users
  for each row when (old.encrypted_password is distinct from new.encrypted_password)
  execute function private.password_changed();

-- 9. Who may run what ------------------------------------------------------------------------------------------------
revoke all on function private.ist_day_start(timestamptz), private.trust_until(timestamptz),
  private.live_session(uuid, uuid), private.serialise(integer, text), private.password_changed()
  from public, anon, authenticated, service_role;
revoke all on function
  public.srv_attempt_begin(text, bytea, bytea), public.srv_attempt_failed(bigint, text),
  public.srv_attempt_done(bigint, uuid), public.srv_attempt_refused(bigint),
  public.srv_after_password(bigint, uuid, uuid, bytea),
  public.srv_code_store(uuid, uuid, bytea, bytea), public.srv_code_take(uuid, uuid),
  public.srv_code_accept(uuid, uuid, bytea, text, bytea), public.srv_sign_out_everywhere(uuid, uuid),
  public.me(), public.dashboard(text), public.forget_browser(bigint)
  from public, anon, authenticated, service_role;
grant execute on function
  public.srv_attempt_begin(text, bytea, bytea), public.srv_attempt_failed(bigint, text),
  public.srv_attempt_done(bigint, uuid), public.srv_attempt_refused(bigint),
  public.srv_after_password(bigint, uuid, uuid, bytea),
  public.srv_code_store(uuid, uuid, bytea, bytea), public.srv_code_take(uuid, uuid),
  public.srv_code_accept(uuid, uuid, bytea, text, bytea), public.srv_sign_out_everywhere(uuid, uuid)
  to service_role;
grant execute on function public.me(), public.dashboard(text), public.forget_browser(bigint) to authenticated;
