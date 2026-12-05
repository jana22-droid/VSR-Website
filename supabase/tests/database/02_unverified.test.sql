-- Unverified sessions: a correct password alone reads nothing (TFA-4). Covers a session that never passed the email
-- check, an expired one, someone else's, a token without a session id, and a session that was signed out (its
-- token is still valid for up to 15 minutes, but the sign-in is gone). Mostly tested with the Master, who otherwise
-- sees the most.
begin;
create extension if not exists pgtap with schema extensions;
select plan(33);

insert into public.application_forms (kind, title, fields) values ('phd', 'PhD positions', '[]');
insert into public.applications (kind, applicant_name, answers_enc, answers_iv, key_version)
  values ('phd', 'Applicant One', '\x00ff', decode(repeat('00', 12), 'hex'), 1);
insert into public.appointments (name, email, purpose, requested_at, manage_token_hash)
  values ('Visitor One', 'visitor@example.com', 'Discuss a project', now() + interval '2 days', decode(repeat('ab', 32), 'hex'));
insert into public.availability_blocks (starts_at, ends_at, kind) values (now(), now() + interval '1 hour', 'blocked');
insert into public.publish_jobs (user_id, summary, paths)
  values ('a0000000-0000-4000-8000-000000000001', 'Test Master updated the PI page', array['content/pi.txt']);
-- verified sessions: an expired one for the Master, a valid one for a PhD
insert into private.verified_sessions (session_id, user_id, until) values
  ('b0000000-0000-4000-8000-0000000000e1', 'a0000000-0000-4000-8000-000000000001', now() - interval '1 second'),
  ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003', now() + interval '1 day');
-- each verified session belongs to a live sign-in (Supabase Auth's own record of it, auth.sessions)
insert into auth.sessions (id, user_id, created_at, updated_at)
  select session_id, user_id, now(), now() from private.verified_sessions on conflict (id) do nothing;

-- 1. The Master's password was right, but the email code was not entered yet: no verified session.
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000001", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000001"}';
select is(private.session_ok(), false, 'not verified: session_ok() is false');
select is_empty('select 1 from public.profiles', 'not verified: no profile, not even their own');
select is_empty('select 1 from public.presence', 'not verified: no presence');
select is_empty('select 1 from public.application_forms', 'not verified: no forms');
select is_empty('select id from public.applications', 'not verified: no applications');
select is_empty('select id from public.appointments', 'not verified: no appointments');
select is_empty('select 1 from public.availability_blocks', 'not verified: no availability');
select is_empty('select 1 from public.publish_jobs', 'not verified: no publish jobs');
select is_empty('select * from public.badges()', 'not verified: no red-dot counts');
select is_empty($$update public.presence set status = 'in' returning 1$$, 'not verified: cannot switch their status');
select throws_ok($$insert into public.application_forms (kind, title, fields) values ('internship', 'X', '[]')$$,
                 '42501', null, 'not verified: cannot write a form');
select throws_ok($$insert into public.availability_blocks (starts_at, ends_at, kind) values (now(), now() + interval '1 hour', 'open')$$,
                 '42501', null, 'not verified: cannot write availability');
select is_empty('delete from public.availability_blocks returning 1', 'not verified: cannot delete availability');

-- 2. An expired verification (day 4 of the email check, TFA-2).
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000001", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-0000000000e1"}';
select is(private.session_ok(), false, 'expired: session_ok() is false');
select is_empty('select 1 from public.profiles', 'expired: no profile');
select is_empty('select id from public.applications', 'expired: no applications');
select is_empty('select 1 from public.availability_blocks', 'expired: no availability');

-- 3. Someone else's verified session id in the Master's token.
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000001", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000003"}';
select is(private.session_ok(), false, 'another user''s session: session_ok() is false');
select is_empty('select 1 from public.profiles', 'another user''s session: no profile');
select is_empty('select id from public.applications', 'another user''s session: no applications');
select is_empty('select 1 from public.availability_blocks', 'another user''s session: no availability');

-- 4. A token without a session id.
set local request.jwt.claims to '{"sub": "a0000000-0000-4000-8000-000000000001", "role": "authenticated"}';
select is(private.session_ok(), false, 'no session id: session_ok() is false');
select is_empty('select 1 from public.profiles', 'no session id: no profile');
select is_empty('select id from public.applications', 'no session id: no applications');

-- 5. A token for a user who has no login at all.
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-0000000000ff", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000003"}';
select is(private.session_ok(), false, 'unknown user: session_ok() is false');
select is(private.my_role(), null, 'unknown user: no role');
select is_empty('select 1 from public.profiles', 'unknown user: no profile');

-- 6. Signed out: the email check was passed, but the sign-in itself has ended (sign out, "sign out everywhere" or a
--    removed login delete Supabase Auth's record of it). The token still looks valid; the database says no.
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000003"}';
select is(private.session_ok(), true, 'verified PhD with a live sign-in: session_ok() is true');
reset role;
delete from auth.sessions where id = 'b0000000-0000-4000-8000-000000000003';
set local role authenticated;
select is(private.session_ok(), false, 'signed out: session_ok() is false at once');
select is_empty('select 1 from public.profiles', 'signed out: no profile');
select is_empty($$update public.presence set status = 'in' returning 1$$, 'signed out: cannot switch their status');
-- a sign-in past the end time Supabase Auth gave it (not_after)
reset role;
insert into auth.sessions (id, user_id, created_at, updated_at, not_after)
  values ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003', now(), now(),
          now() - interval '1 second');
set local role authenticated;
select is(private.session_ok(), false, 'sign-in past its end time: session_ok() is false');

reset role;
select is((select count(*)::integer from public.availability_blocks), 1, 'nothing was deleted by the refused calls');

select * from finish();
rollback;
