-- ROLE-1 and the profile rules: one Master, at most one Submaster, a safe member file path, sane names.
-- Even a change that skips every page and function (straight into the database as its owner) cannot break them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

-- a fifth test user without a profile yet
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-4000-8000-000000000005', 'authenticated',
          'authenticated', 'test-new@example.com', '', now(), now());

select throws_ok($$insert into public.profiles (user_id, role, member_path, display_name, initials)
                   values ('a0000000-0000-4000-8000-000000000005', 'master', null, 'Second Master', 'SM')$$,
                 '23505', null, 'a second Master is refused');
select throws_ok($$update public.profiles set role = 'master', member_path = null
                   where user_id = 'a0000000-0000-4000-8000-000000000003'$$,
                 '23505', null, 'promoting a PhD to Master is refused');
select throws_ok($$update public.profiles set role = 'submaster' where user_id = 'a0000000-0000-4000-8000-000000000003'$$,
                 '23505', null, 'a second Submaster is refused, even when someone tampers with the page');
select lives_ok($$
  update public.profiles set role = 'phd' where role = 'submaster';
  update public.profiles set role = 'submaster' where user_id = 'a0000000-0000-4000-8000-000000000003';
$$, 'ROLE-2: the Submaster swap works in one transaction (old one back to PhD, new one promoted)');
select results_eq($$select user_id from public.profiles where role = 'submaster'$$,
                  $$values ('a0000000-0000-4000-8000-000000000003'::uuid)$$, 'exactly one Submaster after the swap');
select throws_ok($$insert into public.profiles (user_id, role, member_path, display_name, initials, active)
                   values ('a0000000-0000-4000-8000-000000000005', 'phd', 'members/2026/Bhagyasree M.txt', 'B', 'B', true);
                   update public.profiles set role = 'submaster' where user_id = 'a0000000-0000-4000-8000-000000000005'$$,
                 '23505', null, 'still only one Submaster');
select throws_ok($$insert into public.profiles (user_id, role, member_path, display_name, initials)
                   values ('a0000000-0000-4000-8000-000000000005', 'admin', 'members/2026/Bhagyasree M.txt', 'B', 'B')$$,
                 '22P02', null, 'only the three roles exist');

-- the member file path is built into commit paths later, so it must be a plain member file (C7)
select throws_ok($$insert into public.profiles (user_id, role, member_path, display_name, initials)
                   values ('a0000000-0000-4000-8000-000000000005', 'phd', 'members/2026/../../.github/workflows/x.txt', 'B', 'B')$$,
                 '23514', null, 'no ".." path to another folder');
select throws_ok($$insert into public.profiles (user_id, role, member_path, display_name, initials)
                   values ('a0000000-0000-4000-8000-000000000005', 'phd', 'content/pi.txt', 'B', 'B')$$,
                 '23514', null, 'no path outside members/');
select throws_ok($$insert into public.profiles (user_id, role, member_path, display_name, initials)
                   values ('a0000000-0000-4000-8000-000000000005', 'phd', E'members/2026/B\nM.txt', 'B', 'B')$$,
                 '23514', null, 'no line break in a path');
select throws_ok($$insert into public.profiles (user_id, role, member_path, display_name, initials)
                   values ('a0000000-0000-4000-8000-000000000005', 'phd', null, 'B', 'B')$$,
                 '23514', null, 'a PhD login is linked to a member file');
select throws_ok($$insert into public.profiles (user_id, role, member_path, display_name, initials)
                   values ('a0000000-0000-4000-8000-000000000005', 'phd', 'members/2025/Sharan B.txt', 'B', 'B')$$,
                 '23505', null, 'one member file, one login');
select throws_ok($$insert into public.profiles (user_id, role, member_path, display_name, initials)
                   values ('a0000000-0000-4000-8000-000000000005', 'phd', 'members/2026/Bhagyasree M.txt', E'B\u0007', 'B')$$,
                 '23514', null, 'no control characters in a display name');
select throws_ok($$insert into public.profiles (user_id, role, member_path, display_name, initials)
                   values ('a0000000-0000-4000-8000-000000000005', 'phd', 'members/2026/Bhagyasree M.txt', 'Bhagyasree M', 'BMXY')$$,
                 '23514', null, 'initials are 1 to 3 characters');
select lives_ok($$insert into public.profiles (user_id, role, member_path, display_name, initials)
                  values ('a0000000-0000-4000-8000-000000000005', 'phd', 'members/2026/Bhagyasree M.txt', 'Bhagyasree M', 'BM')$$,
                'a correct new PhD login is accepted');
select results_eq($$select status, show_public from public.presence where user_id = 'a0000000-0000-4000-8000-000000000005'$$,
                  $$values ('out'::text, false)$$, 'a new login gets a status row: "out", hidden from the website (PRES-3)');

select * from finish();
rollback;
