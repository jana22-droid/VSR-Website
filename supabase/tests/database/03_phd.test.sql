-- A verified PhD: their own profile, presence and publish jobs; nothing of applications, appointments or forms
-- (C3, D11, ROLE-4). All writes except their own status go through server functions (DB-3).
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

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
  ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003', now() + interval '1 day');
-- each verified session belongs to a live sign-in (Supabase Auth's own record of it, auth.sessions)
insert into auth.sessions (id, user_id, created_at, updated_at)
  select session_id, user_id, now(), now() from private.verified_sessions on conflict (id) do nothing;
-- an earlier switch, two hours ago (the database normally records the time itself, so its rule is paused here)
alter table public.presence disable trigger presence_before_update;
update public.presence set updated_at = now() - interval '2 hours'
  where user_id = 'a0000000-0000-4000-8000-000000000003';
alter table public.presence enable trigger presence_before_update;

set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000003"}';

select is(private.session_ok(), true, 'verified PhD: session_ok() is true');
select is(private.my_role(), 'phd'::public.member_role, 'my_role() is phd');
select is(private.is_admin(), false, 'a PhD is not an admin');
select is(private.is_master(), false, 'a PhD is not the Master');

-- reading
select results_eq('select user_id from public.profiles', $$values ('a0000000-0000-4000-8000-000000000003'::uuid)$$,
                  'profiles: only their own row');
select results_eq('select user_id from public.presence', $$values ('a0000000-0000-4000-8000-000000000003'::uuid)$$,
                  'presence: only their own row');
select results_eq('select summary from public.publish_jobs', $$values ('Sharan B updated About'::text)$$,
                  'publish jobs: only their own');
select is_empty('select 1 from public.application_forms', 'forms: nothing');
select is_empty('select id from public.applications', 'applications: nothing');
select is_empty('select id from public.appointments', 'appointments: nothing');
select is_empty('select 1 from public.availability_blocks', 'availability: nothing');
select is_empty('select * from public.badges()', 'no red-dot counts');
select throws_ok('select answers_enc from public.applications', '42501', null, 'encrypted answers: no access at all');
select throws_ok('select manage_token_hash from public.appointments', '42501', null, 'private link hashes: no access');

-- their own status (PRES-1)
select results_eq($$update public.presence set status = 'in' returning status$$, $$values ('in'::text)$$,
                  'can switch their own status');
select ok((select updated_at from public.presence) = now(), 'switching the status records the time ("since")');
select results_eq($$update public.presence set show_public = true returning show_public$$, $$values (true)$$,
                  'can choose to show their status on the website');
reset role;
select is((select status from public.presence where user_id = 'a0000000-0000-4000-8000-000000000003'), 'in',
          'the switch was stored');
set local role authenticated;
select is_empty($$update public.presence set status = 'in' where user_id <> 'a0000000-0000-4000-8000-000000000003' returning 1$$,
                'cannot switch anyone else''s status');
select throws_ok($$update public.presence set updated_at = now() - interval '1 day'$$, '42501', null,
                 'cannot fake the time of the switch');
select throws_ok($$update public.presence set user_id = 'a0000000-0000-4000-8000-000000000004'$$, '42501', null,
                 'cannot move their status row to someone else');
select throws_ok('delete from public.presence', '42501', null, 'cannot delete their status row');

-- writes that only server functions may do (DB-3)
select throws_ok($$update public.profiles set role = 'master'$$, '42501', null, 'cannot change their own role');
select throws_ok($$update public.profiles set display_name = 'X'$$, '42501', null, 'cannot change their profile directly');
select throws_ok($$insert into public.publish_jobs (user_id, summary, paths) values (auth.uid(), 'x', array['x'])$$,
                 '42501', null, 'cannot write a publish job directly');
select throws_ok($$insert into public.application_forms (kind, title, fields) values ('internship', 'X', '[]')$$,
                 '42501', null, 'cannot write a form');
select throws_ok($$insert into public.availability_blocks (starts_at, ends_at, kind) values (now(), now() + interval '1 hour', 'open')$$,
                 '42501', null, 'cannot write availability');
select throws_ok('select * from private.verified_sessions', '42501', null, 'cannot read the private tables');
select throws_ok($$select private.audit('member.edit', null, null, null)$$, '42501', null, 'cannot write to the audit log');

reset role;
select is((select count(*)::integer from public.availability_blocks), 1, 'availability unchanged');
select is((select role from public.profiles where user_id = 'a0000000-0000-4000-8000-000000000003'),
          'phd'::public.member_role, 'role unchanged');

select * from finish();
rollback;
