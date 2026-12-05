-- Ended logins (graduation, expiry or "End login", ACC-2): the moment active is false, a still-open, verified
-- session reads nothing. A Submaster's role ends with their login (ROLE-3); the Master's login cannot be ended (ACC-5).
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

insert into public.publish_jobs (user_id, summary, paths)
  values ('a0000000-0000-4000-8000-000000000003', 'Sharan B updated About', array['members/2025/Sharan B.txt']);
insert into private.verified_sessions (session_id, user_id, until) values
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', now() + interval '1 day'),
  ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003', now() + interval '1 day');
-- each verified session belongs to a live sign-in (Supabase Auth's own record of it, auth.sessions)
insert into auth.sessions (id, user_id, created_at, updated_at)
  select session_id, user_id, now(), now() from private.verified_sessions on conflict (id) do nothing;
update public.presence set show_public = true, status = 'in'
  where user_id in ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003');

-- Before: the PhD sees their own data.
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000003"}';
select is((select count(*)::integer from public.profiles), 1, 'before: the PhD sees their profile');

-- The login ends (as the members-admin function will do it).
reset role;
update public.profiles set active = false where user_id = 'a0000000-0000-4000-8000-000000000003';
set local role authenticated;
select is(private.session_ok(), false, 'ended: the still-open verified session no longer counts');
select is(private.my_role(), null, 'ended: no role');
select is_empty('select 1 from public.profiles', 'ended: no profile');
select is_empty('select 1 from public.presence', 'ended: no presence');
select is_empty('select 1 from public.publish_jobs', 'ended: no publish jobs');
select is_empty($$update public.presence set status = 'in' returning 1$$, 'ended: cannot switch a status');

reset role;
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select is_empty($$select 1 from public.public_presence() where member_path = 'members/2025/Sharan B.txt'$$,
                'ended: their status dot disappears from the website at once');
reset role;

-- The Submaster's login ends: the role ends with it.
update public.profiles set active = false where user_id = 'a0000000-0000-4000-8000-000000000002';
select is((select role from public.profiles where user_id = 'a0000000-0000-4000-8000-000000000002'),
          'phd'::public.member_role, 'ROLE-3: ending the Submaster''s login also ends the Submaster role');
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000002", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000002"}';
select is(private.is_admin(), false, 'the former Submaster is no longer an admin');
select is_empty('select 1 from public.profiles', 'the former Submaster sees nothing');
reset role;
select lives_ok($$update public.profiles set role = 'submaster' where user_id = 'a0000000-0000-4000-8000-000000000004'$$,
                'the Submaster place is free again for another PhD');

-- Restore (ACC-3): the person needs a new email check, because old verified sessions were deleted on ending.
delete from private.verified_sessions where user_id = 'a0000000-0000-4000-8000-000000000003';
update public.profiles set active = true where user_id = 'a0000000-0000-4000-8000-000000000003';
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000003"}';
select is(private.session_ok(), false, 'restored: still nothing until the email check is passed again');
select is_empty('select 1 from public.profiles', 'restored, not yet verified: no profile');
reset role;
insert into private.verified_sessions (session_id, user_id, until) values
  ('b0000000-0000-4000-8000-0000000000f3', 'a0000000-0000-4000-8000-000000000003', now() + interval '1 day');
-- each verified session belongs to a live sign-in (Supabase Auth's own record of it, auth.sessions)
insert into auth.sessions (id, user_id, created_at, updated_at)
  select session_id, user_id, now(), now() from private.verified_sessions on conflict (id) do nothing;
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-0000000000f3"}';
select is((select count(*)::integer from public.profiles), 1, 'restored and verified again: their profile is back');
reset role;

-- The Master's login cannot be ended (ACC-5).
select throws_ok($$update public.profiles set active = false where role = 'master'$$, '23514', null,
                 'the Master''s login cannot be ended');
select throws_ok($$insert into public.profiles (user_id, role, member_path, display_name, initials)
                   values ('a0000000-0000-4000-8000-000000000003', 'submaster', 'members/2025/Sharan B.txt', 'X', 'X')$$,
                 '23505', null, 'a login has only one profile row');
select throws_ok($$update public.profiles set role = 'submaster' where user_id = 'a0000000-0000-4000-8000-000000000003'$$,
                 '23505', null, 'the new Submaster is in place, so a second one is refused (ROLE-1)');
select is((select count(*)::integer from public.profiles where active), 3, 'three active logins remain');

select * from finish();
rollback;
