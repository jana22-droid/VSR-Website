-- Visitor (anon, the publishable key): no table at all; only the two public functions (D11, C3).
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

-- start from the statuses every new login gets (out; only the Master shown), whatever earlier hand checks on this
-- computer left behind (everything in this file is rolled back at the end)
update public.presence p set status = 'out', show_public = (select role = 'master' from public.profiles where user_id = p.user_id);

-- Fixtures, made as the owner: an open and a closed form, one application, one appointment, one block, one job.
insert into public.application_forms (kind, title, fields, open) values
  ('phd', 'PhD positions', '[{"id": "name", "label": "Name", "type": "short", "required": true}]', true),
  ('project', 'Projects', '[]', false);
insert into public.applications (kind, applicant_name, answers_enc, answers_iv, key_version)
  values ('phd', 'Applicant One', '\x00ff', decode(repeat('00', 12), 'hex'), 1);
insert into public.appointments (name, email, purpose, requested_at, manage_token_hash)
  values ('Visitor One', 'visitor@example.com', 'Discuss a project', now() + interval '2 days', decode(repeat('ab', 32), 'hex'));
insert into public.availability_blocks (starts_at, ends_at, kind) values (now(), now() + interval '1 hour', 'blocked');
insert into public.publish_jobs (user_id, summary, paths)
  values ('a0000000-0000-4000-8000-000000000003', 'Sharan B updated About', array['members/2025/Sharan B.txt']);
update public.presence set status = 'in' where user_id = 'a0000000-0000-4000-8000-000000000001';   -- the Master

set local role anon;
set local request.jwt.claims to '{"role": "anon"}';

select throws_ok('select * from public.profiles', '42501', null, 'visitor cannot read profiles');
select throws_ok('select * from public.presence', '42501', null, 'visitor cannot read presence');
select throws_ok('select * from public.application_forms', '42501', null, 'visitor cannot read forms directly');
select throws_ok('select id from public.applications', '42501', null, 'visitor cannot read applications');
select throws_ok('select id from public.appointments', '42501', null, 'visitor cannot read appointments');
select throws_ok('select * from public.availability_blocks', '42501', null, 'visitor cannot read availability');
select throws_ok('select * from public.publish_jobs', '42501', null, 'visitor cannot read publish jobs');
select throws_ok($$insert into public.applications (kind, applicant_name, answers_enc, answers_iv, key_version)
                  values ('phd', 'Spam', '\x00', decode(repeat('00', 12), 'hex'), 1)$$,
                 '42501', null, 'visitor cannot write an application directly (only through the apply function)');
select throws_ok($$update public.presence set status = 'out'$$, '42501', null, 'visitor cannot switch a status');
select throws_ok('select * from private.verified_sessions', '42501', null, 'visitor cannot reach private tables');
select throws_ok('select * from private.audit_log', '42501', null, 'visitor cannot read the audit log');
select throws_ok('select private.session_ok()', '42501', null, 'visitor cannot even call the helpers');
select throws_ok($$select private.audit('x', null, null, null)$$, '42501', null, 'visitor cannot write to the audit log');
select throws_ok('select * from public.badges()', '42501', null, 'visitor cannot ask for red-dot counts');

-- What visitors may see
select results_eq(
  'select member_path, is_master, status from public.public_presence()',
  $$values (null::text, true, 'in'::text)$$,
  'public presence: only the Master (shown by default, PRES-3), as "in"; PhDs are hidden until they opt in');
select results_eq(
  'select kind, title from public.open_form(''phd'')', $$values ('phd'::text, 'PhD positions'::text)$$,
  'an open form can be read');
select is_empty('select * from public.open_form(''project'')', 'a closed form cannot be read');
select is_empty('select * from public.open_form(''nonsense'')', 'an unknown form gives nothing');

reset role;
-- A PhD who opts in appears too, with nothing but the member file and the status.
update public.presence set show_public = true where user_id = 'a0000000-0000-4000-8000-000000000003';
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select set_eq(
  'select member_path, is_master from public.public_presence()',
  $$values (null::text, true), ('members/2025/Sharan B.txt', false)$$,
  'a PhD who chose "show on website" appears');
reset role;
select set_eq(
  $$select unnest(proargnames[pronargs + 1:]) from pg_proc where oid = 'public.public_presence()'::regprocedure$$,
  array['member_path', 'is_master', 'status', 'since'],
  'public presence returns no name, email or id: only member file, Master flag, status and since');
select is(
  (select count(*)::integer from public.applications), 1,
  'the refused visitor insert left nothing behind');

select * from finish();
rollback;
