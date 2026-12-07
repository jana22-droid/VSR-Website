-- Signing in (Stage 4, build context C4, C5, SES-5, SES-6): the attempt limits, the email code, trusted browsers for
-- three days (the day-4 case), the 6th sign-in in a day, password changes, "sign out everywhere", "Forget this browser"
-- and what a signed-in user may ask for (me, dashboard). Inside one test everything happens at the same moment (the
-- database clock stands still within a transaction), so passing time is shown by moving stored times back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(91);

-- start from the statuses every new login gets (out; only the Master shown), whatever earlier hand checks on this
-- computer left behind (everything in this file is rolled back at the end)
update public.presence p set status = 'out', show_public = (select role = 'master' from public.profiles where user_id = p.user_id);

-- start from no sign-in history at all, even on a local database that has been used (undone with the rest at the end)
delete from private.second_factor_codes;
delete from private.verified_sessions;
delete from private.trusted_devices;
delete from private.sign_in_events;
delete from private.sign_in_guard;

-- hashes used below (any 32 bytes; the server functions send keyed hashes)
create temporary table h (name text primary key, v bytea);
insert into h values
  ('mail-a', decode(repeat('a1', 32), 'hex')), ('mail-b', decode(repeat('b2', 32), 'hex')),
  ('mail-c', decode(repeat('c3', 32), 'hex')), ('mail-d', decode(repeat('d4', 32), 'hex')),
  ('ip-1', decode(repeat('11', 32), 'hex')), ('ip-2', decode(repeat('22', 32), 'hex')),
  ('ip-3', decode(repeat('33', 32), 'hex')), ('ip-4', decode(repeat('44', 32), 'hex')),
  ('dev-1', decode(repeat('d1', 32), 'hex')), ('dev-2', decode(repeat('d2', 32), 'hex')),
  ('code-1', decode(repeat('e1', 32), 'hex')), ('code-2', decode(repeat('e2', 32), 'hex'));
grant select on h to service_role, authenticated;
-- open attempts, collected by the owner (the server functions' role cannot read the private tables itself)
create temporary table ids (k text, id bigint);
grant select on ids to service_role;
create temporary table tu as select private.trust_until(now()) as v;   -- the expected end of trust for "now"
grant select on tu to service_role;
-- live sign-ins (Supabase Auth's own record): two for the Master, one for each PhD
insert into auth.sessions (id, user_id, created_at, updated_at) values
  ('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', now(), now()),
  ('c0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', now(), now()),
  ('c0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003', now(), now()),
  ('c0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000004', now(), now());
-- the second PhD's login was ended
update public.profiles set active = false where user_id = 'a0000000-0000-4000-8000-000000000004';

-- 1. Nobody but the server functions may call the srv_ functions --------------------------------------------------
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000001", "role": "authenticated", "session_id": "c0000000-0000-4000-8000-000000000001"}';
select throws_ok($$select public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-a'), (select v from h where name = 'ip-1'))$$,
  '42501', null, 'a signed-in user cannot start an attempt');
select throws_ok($$select public.srv_code_accept('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001',
  (select v from h where name = 'dev-1'), 'x', (select v from h where name = 'code-1'))$$,
  '42501', null, 'a signed-in user cannot accept a code');
select throws_ok($$select public.srv_sign_out_everywhere('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000003')$$,
  '42501', null, 'a signed-in user cannot sign someone else out');
set local role anon;
select throws_ok($$select public.srv_after_password(1, 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001',
  (select v from h where name = 'dev-1'))$$, '42501', null, 'a visitor cannot mark a session verified');
select throws_ok('select public.me()', '42501', null, 'a visitor cannot call me()');
reset role;

-- 2. Attempts and their limits (SES-6) -----------------------------------------------------------------------------
set local role service_role;
select is((public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-a'), (select v from h where name = 'ip-1')) ->> 'ok')::boolean,
  true, 'a first attempt is allowed');
select throws_ok($$select public.srv_attempt_begin('magic', (select v from h where name = 'mail-a'), (select v from h where name = 'ip-1'))$$,
  '22023', null, 'an unknown kind of attempt is refused');
select throws_ok($$select public.srv_attempt_begin('sign_in', '\x01', (select v from h where name = 'ip-1'))$$,
  '22023', null, 'a hash of the wrong length is refused');
-- four more attempts for the same address (from other networks), still open: the 6th is held back
select public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-a'), (select v from h where name = 'ip-2'))
from generate_series(1, 4);
select is(public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-a'), (select v from h where name = 'ip-3')) ->> 'reason',
  'locked', '5 unfinished or failed attempts in 15 minutes: the 6th waits (attempts sent at once cannot slip past)');
-- they all fail: the 5th failure starts the 15-minute pause, and the account is told (it is the Master's address)
reset role;
insert into ids select 'a', id from private.sign_in_events where email_hash = (select v from h where name = 'mail-a') and ok is null;
set local role service_role;
select is(
  (select array_agg(r ->> 'locked' order by id) from (
     select e.id, public.srv_attempt_failed(e.id, 'test-master@example.com') as r from ids e where e.k = 'a') x),
  array['false', 'false', 'false', 'false', 'true'], 'the 5th failure (and only it) starts the pause');
reset role;
select ok((select locked_until between now() + interval '14 minutes 59 seconds' and now() + interval '15 minutes'
           from private.sign_in_guard where email_hash = (select v from h where name = 'mail-a')),
  'the pause lasts 15 minutes');
set local role service_role;
select is(public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-a'), (select v from h where name = 'ip-4')) - 'wait',
  '{"ok": false, "reason": "locked"}'::jsonb, 'during the pause every attempt is refused, from any network');
select ok((public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-a'), (select v from h where name = 'ip-4')) ->> 'wait')::integer
          between 899 and 900, 'and it says how long to wait (AUTH-4)');
select is((public.srv_attempt_begin('step_up', (select v from h where name = 'mail-a'), (select v from h where name = 'ip-4')) ->> 'reason'),
  'locked', 'retyping the password (step-up) is paused too');
select is((public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-b'), (select v from h where name = 'ip-4')) ->> 'ok')::boolean,
  true, 'another address is not affected');
-- the pause ended 1 second ago (moved back 15 minutes); the failures before it no longer count
reset role;
update private.sign_in_guard set locked_until = now() - interval '1 second' where email_hash = (select v from h where name = 'mail-a');
update private.sign_in_events set at = at - interval '15 minutes 1 second' where email_hash = (select v from h where name = 'mail-a');
set local role service_role;
select is((public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-a'), (select v from h where name = 'ip-4')) ->> 'ok')::boolean,
  true, 'after the pause, signing in is possible again');

-- a notice only for real, active logins (no message for an address nobody uses, or for an ended login)
reset role;
insert into ids select 'b', id from private.sign_in_events where email_hash = (select v from h where name = 'mail-b') and ok is null;
set local role service_role;
select is(
  (select public.srv_attempt_failed(e.id, 'nobody@example.com') from ids e where e.k = 'b'),
  '{"locked": false, "alert": false, "notify": false}'::jsonb, 'a failure is recorded quietly');
reset role;
insert into private.sign_in_events (kind, email_hash, ip_hash, ok)
  select 'sign_in', (select v from h where name = 'mail-c'), (select v from h where name = 'ip-2'), null from generate_series(1, 5);
insert into ids select 'c', id from private.sign_in_events where email_hash = (select v from h where name = 'mail-c') and ok is null;
set local role service_role;
select is(
  (select array_agg(r ->> 'notify' order by id) from (
     select e.id, public.srv_attempt_failed(e.id, 'test-phd-2@example.com') as r from ids e where e.k = 'c') x),
  array['false', 'false', 'false', 'false', 'false'], 'an ended login is paused but never written to');
-- more than 10 failures in a day: told once (C11), even without a pause in between
reset role;
update private.sign_in_guard set locked_until = null where email_hash = (select v from h where name = 'mail-c');
insert into private.sign_in_events (kind, email_hash, ip_hash, ok, at)
  select 'sign_in', (select v from h where name = 'mail-d'), (select v from h where name = 'ip-3'), false,
         greatest(private.ist_day_start(now()), now() - interval '20 minutes')
  from generate_series(1, 10);
insert into private.sign_in_events (kind, email_hash, ip_hash, ok)
  select 'sign_in', (select v from h where name = 'mail-d'), (select v from h where name = 'ip-3'), null from generate_series(1, 2);
insert into ids select 'd', id from private.sign_in_events where email_hash = (select v from h where name = 'mail-d') and ok is null;
insert into ids select 'done', min(id) from private.sign_in_events;
set local role service_role;
select is(
  (select array_agg(r ->> 'alert' order by id) from (
     select e.id, public.srv_attempt_failed(e.id, 'test-submaster@example.com') as r from ids e where e.k = 'd') x),
  array['true', 'false'], 'the 11th failure in a day is reported, once');
select throws_ok($$select public.srv_attempt_failed((select id from ids where k = 'done'), 'x@example.com')$$,
  '22023', null, 'a finished attempt cannot be finished again');

-- 20 attempts from one network address in an hour, then it waits
reset role;
insert into private.sign_in_events (kind, email_hash, ip_hash, ok, at)
  select 'sign_in', decode(lpad(to_hex(g), 64, '0'), 'hex'), decode(repeat('99', 32), 'hex'), false,
         now() - interval '59 minutes' + g * interval '1 second'
  from generate_series(1, 20) g;
set local role service_role;
select is(public.srv_attempt_begin('sign_in', decode(repeat('5a', 32), 'hex'), decode(repeat('99', 32), 'hex')) - 'wait',
  '{"ok": false, "reason": "busy"}'::jsonb, '20 attempts from one network address in an hour: the 21st waits');
select ok((public.srv_attempt_begin('sign_in', decode(repeat('5a', 32), 'hex'), decode(repeat('99', 32), 'hex')) ->> 'wait')::integer
          between 60 and 62, 'until the oldest of them is an hour old');
-- reset emails: 3 per address in an hour
select is(
  (select array_agg(public.srv_attempt_begin('reset', decode(repeat('6b', 32), 'hex'), decode(repeat('7c', 32), 'hex')) ->> 'ok')
   from generate_series(1, 4)),
  array['true', 'true', 'true', 'false'], 'at most 3 reset emails per address in an hour');
-- refused by the bot check (no password was checked): counted for the network address, never against the login
select public.srv_attempt_refused((public.srv_attempt_begin(k, decode(repeat('6f', 32), 'hex'), decode(repeat('f7', 32), 'hex')) ->> 'attempt')::bigint)
from (values ('sign_in'), ('sign_in'), ('sign_in'), ('sign_in'), ('sign_in'), ('step_up'), ('reset'), ('reset'), ('reset')) v(k);
select is((public.srv_attempt_begin('sign_in', decode(repeat('6f', 32), 'hex'), decode(repeat('f8', 32), 'hex')) ->> 'ok')::boolean,
  true, 'robots that fail the bot check cannot pause signing in for a login');
select is((public.srv_attempt_begin('reset', decode(repeat('6f', 32), 'hex'), decode(repeat('f8', 32), 'hex')) ->> 'ok')::boolean,
  true, 'nor use up its reset emails');
select throws_ok($$select public.srv_attempt_refused((select id from ids where k = 'done'))$$,
  '22023', null, 'a finished attempt cannot be marked as refused');
reset role;
select is((select count(*)::integer from private.sign_in_events where ip_hash = decode(repeat('f7', 32), 'hex') and kind = 'bot' and ok = false),
  9, 'refused attempts stay counted for their network address (20 an hour)');
set local role service_role;
-- the maintenance switch stops sign-ins (C11)
reset role;
update private.settings set value = '{"on": true, "message": "Back at 18:00"}' where key = 'maintenance';
set local role service_role;
select is(public.srv_attempt_begin('sign_in', decode(repeat('8d', 32), 'hex'), decode(repeat('8e', 32), 'hex')),
  '{"ok": false, "reason": "maintenance", "message": "Back at 18:00"}'::jsonb, 'maintenance: no sign-ins');
reset role;
update private.settings set value = '{"on": false, "message": ""}' where key = 'maintenance';

-- 3. Trust lasts until 00:00 India time at the start of the 4th day (TFA-2) ----------------------------------------
select is(private.trust_until('2026-12-07 09:00+05:30'), '2026-12-10 00:00+05:30'::timestamptz, 'Monday morning -> Thursday 00:00');
select is(private.trust_until('2026-12-07 00:00+05:30'), '2026-12-10 00:00+05:30'::timestamptz, 'Monday 00:00 -> Thursday 00:00');
select is(private.trust_until('2026-12-07 23:59:59+05:30'), '2026-12-10 00:00+05:30'::timestamptz, 'Monday 23:59:59 -> Thursday 00:00');
select is(private.trust_until('2026-12-06 20:00+00'), '2026-12-10 00:00+05:30'::timestamptz,
  'Sunday 20:00 in London is already Monday in India -> Thursday 00:00 India time');
select is(private.trust_until('2026-11-30 18:00+05:30'), '2026-12-03 00:00+05:30'::timestamptz, 'across a month end');
select is(private.trust_until('2026-12-30 10:00+05:30'), '2027-01-02 00:00+05:30'::timestamptz, 'across a year end');
select is(private.trust_until('2028-02-27 10:00+05:30'), '2028-03-01 00:00+05:30'::timestamptz, 'across 29 February');

-- 4. After a correct password: is a code needed (TFA-1)? -------------------------------------------------------------
create temporary table att (k text primary key, id bigint);
grant select, insert on att to service_role;
set local role service_role;
insert into att select 'm1', (public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-b'), (select v from h where name = 'ip-1')) ->> 'attempt')::bigint;
select is(public.srv_after_password((select id from att where k = 'm1'), 'a0000000-0000-4000-8000-000000000001',
  'c0000000-0000-4000-8000-000000000001', (select v from h where name = 'dev-1')),
  '{"state": "code", "reason": "new"}'::jsonb, 'a new browser needs a code');
select throws_ok($$select public.srv_after_password((select id from att where k = 'm1'), 'a0000000-0000-4000-8000-000000000001',
  'c0000000-0000-4000-8000-000000000001', (select v from h where name = 'dev-1'))$$, '22023', null,
  'one attempt cannot be used twice');

-- the code: stored (only its HMAC), at most 3 in 15 minutes
select is((public.srv_code_store('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001',
  (select v from h where name = 'dev-1'), (select v from h where name = 'code-2')) ->> 'ok')::boolean, true, 'a code is stored');
select is((public.srv_code_store('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001',
  (select v from h where name = 'dev-1'), (select v from h where name = 'code-2')) ->> 'ok')::boolean, true, 'a second code replaces it');
select is((public.srv_code_store('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001',
  (select v from h where name = 'dev-1'), (select v from h where name = 'code-1')) ->> 'ok')::boolean, true, 'a third code');
select is(public.srv_code_store('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001',
  (select v from h where name = 'dev-1'), (select v from h where name = 'code-2')) - 'wait',
  '{"ok": false, "reason": "wait"}'::jsonb, 'a fourth code within 15 minutes is refused (TFA-3)');
reset role;
select is((select code_hmac from private.second_factor_codes where user_id = 'a0000000-0000-4000-8000-000000000001'),
  (select v from h where name = 'code-1'), 'the last code stored is the one that counts');
select ok((select expires_at = now() + interval '10 minutes' from private.second_factor_codes
           where user_id = 'a0000000-0000-4000-8000-000000000001'), 'a code lasts 10 minutes');
set local role service_role;

-- trying the code: each try is counted before the comparison
select is(public.srv_code_take('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002'),
  '{"state": "none"}'::jsonb, 'the code does not work for another session of the same login');
select is(public.srv_code_take('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001'),
  jsonb_build_object('state', 'check', 'hmac', repeat('e1', 32), 'left', 4), 'a try hands over the HMAC and counts');
-- a wrong code: accept refuses, nothing is trusted
select is(public.srv_code_accept('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001',
  (select v from h where name = 'dev-1'), 'Chrome on Windows', (select v from h where name = 'code-2')),
  '{"ok": false, "reason": "none"}'::jsonb, 'the database refuses to trust without the right code');
reset role;
select is_empty($$select 1 from private.trusted_devices where user_id = 'a0000000-0000-4000-8000-000000000001'$$,
  'no browser was trusted');
set local role service_role;
-- the right code
select is((public.srv_code_accept('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001',
  (select v from h where name = 'dev-1'), 'Chrome on Windows', (select v from h where name = 'code-1')) ->> 'until')::timestamptz,
  (select v from tu), 'the right code: trusted until 00:00 India time at the start of the 4th day');
select is(public.srv_code_take('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001'),
  '{"state": "none"}'::jsonb, 'a code works once');
reset role;
select ok((select not revoked and label = 'Chrome on Windows' and trusted_until = private.trust_until(now())
           from private.trusted_devices where user_id = 'a0000000-0000-4000-8000-000000000001'
             and device_hash = (select v from h where name = 'dev-1')), 'the browser is trusted');
select ok((select until = private.trust_until(now()) and device_hash = (select v from h where name = 'dev-1')
           from private.verified_sessions where session_id = 'c0000000-0000-4000-8000-000000000001'),
  'the session is verified for as long');
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000001", "role": "authenticated", "session_id": "c0000000-0000-4000-8000-000000000001"}';
select is(private.session_ok(), true, 'the database now lets this session read (TFA-4)');
select is(public.me() - 'until' - 'presence', '{"state": "ok", "role": "master", "name": "Test Master", "initials": "TM", "member": null,
                                                "alerts": {"publish_failed": false}}'::jsonb,
  'me(): who is signed in');
select is((public.me() -> 'presence') - 'since', '{"status": "out", "show": true}'::jsonb,
  'me(): and their own status (the Master''s is shown on the website by default, PRES-3)');
reset role;
set local role service_role;
select is(public.srv_code_store('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001',
  (select v from h where name = 'dev-1'), (select v from h where name = 'code-2')),
  '{"ok": false, "reason": "verified"}'::jsonb, 'no code is sent to a session that is already verified');

-- the same browser on day 2 and day 3: no code; on day 4: a code (shown by moving the trust back by 1, 2 and 3 days)
insert into att select 'm2', (public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-b'), (select v from h where name = 'ip-1')) ->> 'attempt')::bigint;
select is(public.srv_after_password((select id from att where k = 'm2'), 'a0000000-0000-4000-8000-000000000001',
  'c0000000-0000-4000-8000-000000000002', (select v from h where name = 'dev-1')) ->> 'state', 'ok',
  'the trusted browser signs in again without a code');
reset role;
update private.trusted_devices set verified_at = verified_at - interval '1 day', trusted_until = trusted_until - interval '1 day'
  where device_hash = (select v from h where name = 'dev-1');
set local role service_role;
insert into att select 'm3', (public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-b'), (select v from h where name = 'ip-1')) ->> 'attempt')::bigint;
select is(public.srv_after_password((select id from att where k = 'm3'), 'a0000000-0000-4000-8000-000000000001',
  'c0000000-0000-4000-8000-000000000002', (select v from h where name = 'dev-1')) ->> 'state', 'ok', 'day 2: no code');
reset role;
update private.trusted_devices set verified_at = verified_at - interval '1 day', trusted_until = trusted_until - interval '1 day'
  where device_hash = (select v from h where name = 'dev-1');
set local role service_role;
insert into att select 'm4', (public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-b'), (select v from h where name = 'ip-1')) ->> 'attempt')::bigint;
select is(public.srv_after_password((select id from att where k = 'm4'), 'a0000000-0000-4000-8000-000000000001',
  'c0000000-0000-4000-8000-000000000002', (select v from h where name = 'dev-1')) ->> 'state', 'ok', 'day 3: no code');
reset role;
update private.trusted_devices set verified_at = verified_at - interval '1 day', trusted_until = trusted_until - interval '1 day'
  where device_hash = (select v from h where name = 'dev-1');
update private.verified_sessions set until = until - interval '3 days'
  where session_id in ('c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002');
set local role service_role;
insert into att select 'm5', (public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-b'), (select v from h where name = 'ip-1')) ->> 'attempt')::bigint;
select is(public.srv_after_password((select id from att where k = 'm5'), 'a0000000-0000-4000-8000-000000000001',
  'c0000000-0000-4000-8000-000000000002', (select v from h where name = 'dev-1')),
  '{"state": "code", "reason": "expired"}'::jsonb, 'day 4: a code again (TFA-2)');
-- an open session on day 4: the next request needs a code too, but not the password
reset role;
set local role authenticated;
select is(private.session_ok(), false, 'day 4: the open session no longer reads');
select is(public.me(), '{"state": "code"}'::jsonb, 'me(): the email check is needed, and nothing else is told');
reset role;

-- the 6th successful sign-in today needs a code, even on a trusted browser (the 5 above were today, on any browser)
update private.trusted_devices set trusted_until = private.trust_until(now()), revoked = false
  where device_hash = (select v from h where name = 'dev-1');
select is((select count(*)::integer from private.sign_in_events
           where user_id = 'a0000000-0000-4000-8000-000000000001' and kind = 'sign_in' and ok), 5,
  'five successful sign-ins so far today');
set local role service_role;
insert into att select 'm6', (public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-b'), (select v from h where name = 'ip-1')) ->> 'attempt')::bigint;
select is(public.srv_after_password((select id from att where k = 'm6'), 'a0000000-0000-4000-8000-000000000001',
  'c0000000-0000-4000-8000-000000000002', (select v from h where name = 'dev-1')),
  '{"state": "code", "reason": "many"}'::jsonb, 'the 6th sign-in today needs a code (TFA-1)');
-- yesterday's sign-ins do not count
reset role;
update private.sign_in_events set at = private.ist_day_start(now()) - interval '1 second'
  where user_id = 'a0000000-0000-4000-8000-000000000001' and kind = 'sign_in' and ok;
set local role service_role;
insert into att select 'm7', (public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-b'), (select v from h where name = 'ip-1')) ->> 'attempt')::bigint;
select is(public.srv_after_password((select id from att where k = 'm7'), 'a0000000-0000-4000-8000-000000000001',
  'c0000000-0000-4000-8000-000000000002', (select v from h where name = 'dev-1')) ->> 'state', 'ok',
  'sign-ins before 00:00 India time count for yesterday');

-- an ended login with the right password: "gone" (the gatekeeper answers as for a wrong password)
reset role;
update private.sign_in_guard set locked_until = null;
delete from private.sign_in_events where email_hash = (select v from h where name = 'mail-c');
set local role service_role;
insert into att select 'p2', (public.srv_attempt_begin('sign_in', (select v from h where name = 'mail-c'), (select v from h where name = 'ip-1')) ->> 'attempt')::bigint;
select is(public.srv_after_password((select id from att where k = 'p2'), 'a0000000-0000-4000-8000-000000000004',
  'c0000000-0000-4000-8000-000000000004', (select v from h where name = 'dev-2')),
  '{"state": "gone"}'::jsonb, 'an ended login cannot get in, even with the right password');
select is(public.srv_code_store('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-000000000004',
  (select v from h where name = 'dev-2'), (select v from h where name = 'code-1')),
  '{"ok": false, "reason": "gone"}'::jsonb, 'and no code is sent to it');
-- a session that no longer exists (signed out)
insert into att select 'p1', (public.srv_attempt_begin('sign_in', decode(repeat('f1', 32), 'hex'), (select v from h where name = 'ip-1')) ->> 'attempt')::bigint;
select is(public.srv_after_password((select id from att where k = 'p1'), 'a0000000-0000-4000-8000-000000000003',
  'c0000000-0000-4000-8000-0000000000ff', (select v from h where name = 'dev-2')),
  '{"state": "gone"}'::jsonb, 'a sign-in that no longer exists is "gone"');

-- 5. Codes: 5 tries, then the code dies; an old code has expired ------------------------------------------------------
select is((public.srv_code_store('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000003',
  (select v from h where name = 'dev-2'), (select v from h where name = 'code-1')) ->> 'ok')::boolean, true, 'a code for a PhD');
select is(
  (select array_agg(public.srv_code_take('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000003') ->> 'state')
   from generate_series(1, 6)),
  array['check', 'check', 'check', 'check', 'check', 'dead'], 'five tries, then the code is dead (TFA-3)');
select is(public.srv_code_accept('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000003',
  (select v from h where name = 'dev-2'), 'Firefox on Linux', (select v from h where name = 'code-1')) ->> 'ok', 'true',
  'a right code after its 5th try still counts (the 5th try was the right one)');
reset role;
delete from private.verified_sessions where user_id = 'a0000000-0000-4000-8000-000000000003';
update private.second_factor_codes set window_start = now() - interval '16 minutes';
set local role service_role;
select is((public.srv_code_store('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000003',
  (select v from h where name = 'dev-2'), (select v from h where name = 'code-2')) ->> 'ok')::boolean, true, 'another code');
reset role;
update private.second_factor_codes set expires_at = now() - interval '1 second' where user_id = 'a0000000-0000-4000-8000-000000000003';
set local role service_role;
select is(public.srv_code_take('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000003'),
  '{"state": "expired"}'::jsonb, 'a code older than 10 minutes has expired');
select is(public.srv_code_accept('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000003',
  (select v from h where name = 'dev-2'), 'Firefox on Linux', (select v from h where name = 'code-2')) ->> 'ok', 'false',
  'an expired code is refused by the database too');
reset role;

-- 6. Dashboard and "Forget this browser" (TFA-5) ----------------------------------------------------------------------
update private.verified_sessions set until = private.trust_until(now())
  where session_id = 'c0000000-0000-4000-8000-000000000002';
insert into private.trusted_devices (user_id, device_hash, label, verified_at, trusted_until, last_seen)
  values ('a0000000-0000-4000-8000-000000000001', (select v from h where name = 'dev-2'), 'Safari on iPhone',
          now() - interval '1 day', now() + interval '1 day', now() - interval '1 day');
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000001", "role": "authenticated", "session_id": "c0000000-0000-4000-8000-000000000002"}';
select is(
  (select jsonb_agg(b - 'id' - 'until' - 'seen') from jsonb_array_elements(public.dashboard(repeat('d1', 32)) -> 'account' -> 'browsers') b),
  '[{"label": "Chrome on Windows", "current": true}, {"label": "Safari on iPhone", "current": false}]'::jsonb,
  'the Account tile lists the trusted browsers, this one first');
select is(public.forget_browser(-1), false, 'forgetting a browser that is not yours does nothing');
reset role;
-- forget this browser: its trust and its verified session end at once
create temporary table dev1 as select id from private.trusted_devices where device_hash = (select v from h where name = 'dev-1');
grant select on dev1 to authenticated;
set local role authenticated;
select is(public.forget_browser((select id from dev1)), true, '"Forget this browser"');
select is(private.session_ok(), false, 'that browser''s session needs the email check again');
select throws_ok('select public.dashboard()', '42501', null, 'and the dashboard refuses until then');
reset role;
-- someone else's browser cannot be forgotten (the PhD tries the Master's iPhone)
insert into private.verified_sessions (session_id, user_id, until)
  values ('c0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003', now() + interval '1 day')
  on conflict (session_id) do update set until = excluded.until;
create temporary table dev2 as select id from private.trusted_devices where label = 'Safari on iPhone';
grant select on dev2 to authenticated;
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "c0000000-0000-4000-8000-000000000003"}';
select is(public.forget_browser((select id from dev2)), false, 'nobody can forget another person''s browser');
reset role;
select is((select revoked from private.trusted_devices where label = 'Safari on iPhone'), false, 'the iPhone is still trusted');

-- 7. A new password ends every browser's trust, however it was changed (TFA-1) ----------------------------------------
update auth.users set encrypted_password = encrypted_password where id = 'a0000000-0000-4000-8000-000000000001';
select is((select revoked from private.trusted_devices where label = 'Safari on iPhone'), false,
  'saving the same password changes nothing');
update auth.users set encrypted_password = 'changed' where id = 'a0000000-0000-4000-8000-000000000001';
select is((select bool_and(revoked) from private.trusted_devices where user_id = 'a0000000-0000-4000-8000-000000000001'), true,
  'a new password: no browser of the login is trusted any more');
select is_empty($$select 1 from private.verified_sessions where user_id = 'a0000000-0000-4000-8000-000000000001'$$,
  'and no session of the login counts as verified');

-- 8. Sign out everywhere (SES-5) ------------------------------------------------------------------------------------
set local role service_role;
select is(public.srv_sign_out_everywhere('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001'),
  '{"ok": false, "reason": "not_verified"}'::jsonb, 'a session without the email check cannot sign everyone out');
select is(public.srv_sign_out_everywhere('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000003'),
  '{"ok": true}'::jsonb, 'a verified session signs its own login out everywhere');
reset role;
select is((select bool_and(revoked) from private.trusted_devices where user_id = 'a0000000-0000-4000-8000-000000000003'), true,
  'every browser of that login is forgotten');
select is_empty($$select 1 from private.verified_sessions where user_id = 'a0000000-0000-4000-8000-000000000003'$$,
  'no session of that login is verified any more');
select is((select count(*)::integer from private.audit_log
           where action = 'account.sign_out_everywhere' and actor = 'a0000000-0000-4000-8000-000000000003'), 1,
  'and it is in the audit log');

-- 9. me() for the cases that are not "ok" ------------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000004", "role": "authenticated", "session_id": "c0000000-0000-4000-8000-000000000004"}';
select is(public.me(), '{"state": "gone"}'::jsonb, 'me(): an ended login is gone');
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "c0000000-0000-4000-8000-0000000000ff"}';
select is(public.me(), '{"state": "gone"}'::jsonb, 'me(): a signed-out session is gone');
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "c0000000-0000-4000-8000-000000000001"}';
select is(public.me(), '{"state": "gone"}'::jsonb, 'me(): another login''s session id is gone');
reset role;

select * from finish();
rollback;
