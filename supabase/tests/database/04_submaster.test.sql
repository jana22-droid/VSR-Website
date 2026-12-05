-- The verified Submaster: everything except applications, appointments and role changes (C3, ROLE-3, ROLE-4).
-- ROLE-4 asks for proof in the database, not only in the page: these tests are that proof.
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

insert into public.application_forms (kind, title, fields) values ('phd', 'PhD positions', '[]');
insert into public.applications (kind, applicant_name, answers_enc, answers_iv, key_version)
  values ('phd', 'Applicant One', '\x00ff', decode(repeat('00', 12), 'hex'), 1);
insert into public.appointments (name, email, purpose, requested_at, manage_token_hash)
  values ('Visitor One', 'visitor@example.com', 'Discuss a project', now() + interval '2 days', decode(repeat('ab', 32), 'hex'));
insert into public.availability_blocks (starts_at, ends_at, kind) values (now(), now() + interval '1 hour', 'blocked');
insert into public.publish_jobs (user_id, summary, paths) values
  ('a0000000-0000-4000-8000-000000000003', 'Sharan B updated About', array['members/2025/Sharan B.txt']),
  ('a0000000-0000-4000-8000-000000000004', 'Hibathu Rahma updated From', array['members/2026/Hibathu Rahma.txt']),
  ('a0000000-0000-4000-8000-000000000002', 'Anshuman Bera added a photo', array['gallery/2026-11 Lab day 1.jpg']);
insert into private.verified_sessions (session_id, user_id, until) values
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', now() + interval '1 day');
-- each verified session belongs to a live sign-in (Supabase Auth's own record of it, auth.sessions)
insert into auth.sessions (id, user_id, created_at, updated_at)
  select session_id, user_id, now(), now() from private.verified_sessions on conflict (id) do nothing;

set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000002", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000002"}';

select is(private.session_ok(), true, 'verified Submaster: session_ok() is true');
select is(private.my_role(), 'submaster'::public.member_role, 'my_role() is submaster');
select is(private.is_admin(), true, 'the Submaster is an admin');
select is(private.is_master(), false, 'the Submaster is not the Master');

-- what the Submaster may see
select is((select count(*)::integer from public.profiles), 4, 'profiles: all four logins');
select is((select count(*)::integer from public.publish_jobs), 3, 'publish jobs: everyone''s');
select results_eq('select user_id from public.presence', $$values ('a0000000-0000-4000-8000-000000000002'::uuid)$$,
                  'presence: only their own row');

-- ROLE-4: applications and appointments are blocked in the database
select is_empty('select id from public.applications', 'applications: nothing');
select is_empty('select id, applicant_name from public.applications where kind = ''phd''', 'applications: nothing, also when asked by kind');
select throws_ok('select answers_enc from public.applications', '42501', null, 'encrypted answers: no access at all');
select is_empty('select id from public.appointments', 'appointments: nothing');
select throws_ok('select manage_token_hash from public.appointments', '42501', null, 'private link hashes: no access');
select is_empty('select 1 from public.availability_blocks', 'availability: nothing');
select is_empty('select 1 from public.application_forms', 'application forms: nothing');
select is_empty('select * from public.badges()', 'no red-dot counts for applications or appointments');
select throws_ok($$insert into public.application_forms (kind, title, fields) values ('internship', 'X', '[]')$$,
                 '42501', null, 'cannot write an application form');
select is_empty($$update public.application_forms set open = false returning 1$$, 'cannot close a form');
select throws_ok($$insert into public.availability_blocks (starts_at, ends_at, kind) values (now(), now() + interval '1 hour', 'open')$$,
                 '42501', null, 'cannot write availability');
select is_empty('delete from public.availability_blocks returning 1', 'cannot delete availability');

-- ROLE-3: no role changes, not even their own; all member changes go through server functions
select throws_ok($$update public.profiles set role = 'master' where user_id = auth.uid()$$, '42501', null,
                 'cannot promote themselves');
select throws_ok($$update public.profiles set active = false where role = 'master'$$, '42501', null,
                 'cannot act on the Master''s account');
select throws_ok($$update public.profiles set role = 'phd' where user_id = auth.uid()$$, '42501', null,
                 'cannot change their own role');

reset role;
select is((select count(*)::integer from public.application_forms where open), 1, 'the form is still open');
select is((select role from public.profiles where user_id = 'a0000000-0000-4000-8000-000000000002'),
          'submaster'::public.member_role, 'role unchanged');

select * from finish();
rollback;
