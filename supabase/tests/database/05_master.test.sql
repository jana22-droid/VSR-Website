-- The verified Master: reads everything listed in D11, writes forms and availability directly; reading answers,
-- Mail me, appointment changes and member changes go through server functions (DB-3, DB-5).
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

insert into public.application_forms (kind, title, fields) values ('phd', 'PhD positions', '[]');
insert into public.applications (kind, applicant_name, answers_enc, answers_iv, key_version, status, mailed_at) values
  ('phd', 'Applicant One', '\x00ff', decode(repeat('00', 12), 'hex'), 1, 'new', null),
  ('phd', 'Applicant Two', '\x01ff', decode(repeat('01', 12), 'hex'), 1, 'new', null),
  ('phd', 'Applicant Three', null, null, null, 'mailed', now());
insert into public.appointments (name, email, purpose, requested_at, manage_token_hash, status, scheduled_at) values
  ('Visitor One', 'one@example.com', 'Discuss a project', now() + interval '2 days', decode(repeat('ab', 32), 'hex'), 'pending', null),
  ('Visitor Two', 'two@example.com', 'Lab visit', now() + interval '3 days', decode(repeat('cd', 32), 'hex'), 'approved', now() + interval '3 days');
insert into public.publish_jobs (user_id, summary, paths) values
  ('a0000000-0000-4000-8000-000000000003', 'Sharan B updated About', array['members/2025/Sharan B.txt']),
  ('a0000000-0000-4000-8000-000000000002', 'Anshuman Bera added a photo', array['gallery/2026-11 Lab day 1.jpg']);
insert into private.verified_sessions (session_id, user_id, until) values
  ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', now() + interval '1 day');
-- each verified session belongs to a live sign-in (Supabase Auth's own record of it, auth.sessions)
insert into auth.sessions (id, user_id, created_at, updated_at)
  select session_id, user_id, now(), now() from private.verified_sessions on conflict (id) do nothing;

set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000001", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000001"}';

select is(private.session_ok(), true, 'verified Master: session_ok() is true');
select is(private.my_role(), 'master'::public.member_role, 'my_role() is master');
select is(private.is_master(), true, 'is_master() is true');
select is(private.is_admin(), true, 'the Master is an admin');

select is((select count(*)::integer from public.profiles), 4, 'profiles: all four logins');
select is((select count(*)::integer from public.publish_jobs), 2, 'publish jobs: everyone''s');
select results_eq('select user_id from public.presence', $$values ('a0000000-0000-4000-8000-000000000001'::uuid)$$,
                  'presence: only their own row');
select is((select count(*)::integer from public.applications), 3, 'applications: the list');
select throws_ok('select answers_enc from public.applications', '42501', null,
                 'not even the Master reads the encrypted answers directly (decrypted only by a server function)');
select throws_ok('select * from public.applications', '42501', null, 'select * is refused, so answers never slip out');
select throws_ok($$update public.applications set status = 'mailed', mailed_at = now()$$, '42501', null,
                 'Mail me goes through a server function, never a direct update');
select throws_ok('delete from public.applications', '42501', null, 'applications are not deleted directly');
select is((select count(*)::integer from public.appointments), 2, 'appointments: the list');
select throws_ok('select manage_token_hash from public.appointments', '42501', null, 'private link hashes: no access');
select throws_ok($$update public.appointments set status = 'declined'$$, '42501', null,
                 'appointment changes go through a server function');
select results_eq('select new_applications, pending_appointments from public.badges()', $$values (2, 1)$$,
                  'red-dot counts: 2 new applications, 1 pending request');

-- what the Master writes directly
select lives_ok($$insert into public.application_forms (kind, title, fields) values ('internship', 'Internships', '[]')$$,
                'can add an application form');
select results_eq($$update public.application_forms set open = false where kind = 'phd' returning open$$,
                  $$values (false)$$, 'can close a form');
select lives_ok($$insert into public.availability_blocks (starts_at, ends_at, kind) values (now(), now() + interval '30 minutes', 'blocked')$$,
                'can block a slot');
select results_eq('delete from public.availability_blocks returning kind', $$values ('blocked'::text)$$,
                  'can unblock it again');

-- member and role changes go through server functions
select throws_ok($$update public.profiles set role = 'submaster' where user_id = 'a0000000-0000-4000-8000-000000000003'$$,
                 '42501', null, 'role changes go through a server function (step-up, emails, audit)');
select throws_ok($$delete from public.profiles where role = 'phd'$$, '42501', null, 'logins are not deleted directly');
select throws_ok('select * from private.audit_log', '42501', null, 'the audit log is read through the dashboard, not directly');
select throws_ok('select * from private.settings', '42501', null, 'settings are changed through server functions');

reset role;
select is((select count(*)::integer from public.applications where status = 'new'), 2, 'applications unchanged');

select * from finish();
rollback;
