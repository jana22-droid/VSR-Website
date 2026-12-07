-- Status dots (PRES-1 to PRES-5): a status not switched since the last 19:00 India time counts as "out", worked out
-- when it is read (the expected boundary is computed here in a second, independent way); and the switch itself,
-- set_presence(), used through the gatekeeper (PATCH /api/presence): own row only, after the email check only.
begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

-- the last 19:00 in India at or before now, computed differently from the function
create temporary table cut as
  select (date_trunc('day', (now() at time zone 'Asia/Kolkata') - interval '19 hours') + interval '19 hours')
         at time zone 'Asia/Kolkata' as at;
grant select on cut to anon, authenticated;

-- start from the statuses every new login gets (out; only the Master shown), whatever earlier hand checks on this
-- computer left behind (everything in this file is rolled back at the end)
update public.presence p set status = 'out', show_public = (select role = 'master' from public.profiles where user_id = p.user_id);

update public.presence set status = 'in'
  where user_id = 'a0000000-0000-4000-8000-000000000001';           -- the Master, shown by default
update public.presence set status = 'in', show_public = true
  where user_id = 'a0000000-0000-4000-8000-000000000003';           -- a PhD who opted in

select ok((select at from cut) <= now() and (select at from cut) > now() - interval '24 hours',
          'the boundary is the last 19:00 IST, within the past day');
select is(extract(hour from (select at from cut) at time zone 'Asia/Kolkata')::integer, 19, 'the boundary is at 19:00 IST');

-- Set the switch times for the test (the database normally records them itself, so its rule is paused here).
alter table public.presence disable trigger presence_before_update;
-- switched on exactly at the boundary: still "in"
update public.presence set updated_at = (select at from cut) where user_id = 'a0000000-0000-4000-8000-000000000001';
-- switched on one microsecond before it: "out" (the evening switch-off)
update public.presence set updated_at = (select at from cut) - interval '1 microsecond'
  where user_id = 'a0000000-0000-4000-8000-000000000003';
alter table public.presence enable trigger presence_before_update;

set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select results_eq($$select status from public.public_presence() where is_master$$, $$values ('in'::text)$$,
                  'switched on at 19:00 IST or later: "in"');
select results_eq($$select status from public.public_presence() where not is_master$$, $$values ('out'::text)$$,
                  'switched on before the last 19:00 IST: "out"');
select results_eq($$select since from public.public_presence() where not is_master$$, $$select at from cut$$,
                  '"out since" is the 19:00 switch-off');
select results_eq($$select since from public.public_presence() where is_master$$, $$select at from cut$$,
                  '"in since" is the time of the switch');
reset role;

-- Changing only "show on website" keeps the time of the last switch; switching the status records a new time.
update public.presence set show_public = false where user_id = 'a0000000-0000-4000-8000-000000000001';
select is((select updated_at from public.presence where user_id = 'a0000000-0000-4000-8000-000000000001'),
          (select at from cut), 'changing only "show on website" keeps "since"');
update public.presence set status = 'in' where user_id = 'a0000000-0000-4000-8000-000000000003';
select is((select updated_at from public.presence where user_id = 'a0000000-0000-4000-8000-000000000003'), now(),
          'switching "in" again starts a new "since", even from an expired "in"');

set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select results_eq($$select member_path, status from public.public_presence()$$,
                  $$values ('members/2025/Sharan B.txt'::text, 'in'::text)$$,
                  'the Master chose to hide the status, so only the PhD remains, now "in"');
reset role;


-- The rule itself, at fixed moments (India time is UTC+5:30 all year).
select is(private.presence_cut('2026-12-06 19:00:00+05:30'), '2026-12-06 19:00:00+05:30'::timestamptz,
          'at 19:00 sharp, the boundary is that 19:00');
select is(private.presence_cut('2026-12-06 18:59:59.999999+05:30'), '2026-12-05 19:00:00+05:30'::timestamptz,
          'a moment before 19:00, the boundary is the evening before');
select is(private.presence_cut('2026-12-07 00:30:00+05:30'), '2026-12-06 19:00:00+05:30'::timestamptz,
          'after midnight, the boundary is still the evening before');
select is(private.presence_cut('2026-12-06 13:30:00+00'), '2026-12-06 19:00:00+05:30'::timestamptz,
          'the same in UTC terms: 19:00 IST is 13:30 UTC');

-- The switch, set_presence(). Sessions: a verified one for the PhD Sharan B, none for the PhD Hibathu Rahma.
insert into private.verified_sessions (session_id, user_id, until) values
  ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003', now() + interval '1 day');
insert into auth.sessions (id, user_id, created_at, updated_at) values
  ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003', now(), now()),
  ('b0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000004', now(), now())
  on conflict (id) do nothing;
-- Sharan B: "in", shown, switched on earlier today (half-way between the last 19:00 IST and now, so the test passes
-- at any hour); the Master: "out", hidden (from above)
alter table public.presence disable trigger presence_before_update;
update public.presence set status = 'in', show_public = true, updated_at = (select at + (now() - at) / 2 from cut)
  where user_id = 'a0000000-0000-4000-8000-000000000003';
alter table public.presence enable trigger presence_before_update;
create temporary table before_master as
  select status, show_public, updated_at from public.presence where user_id = 'a0000000-0000-4000-8000-000000000001';
grant select on before_master to authenticated;

set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000003"}';
select is(public.me() -> 'presence',
          jsonb_build_object('status', 'in', 'since', (select at + (now() - at) / 2 from cut), 'show', true),
          'me() gives the own status');
select is(public.dashboard() -> 'presence', public.me() -> 'presence', 'and so does the Profile page''s dashboard()');
select is(public.set_presence(p_show => false),
          jsonb_build_object('status', 'in', 'since', (select at + (now() - at) / 2 from cut), 'show', false),
          'hiding the status keeps "in" and its "since"');
select is(public.set_presence('out'), jsonb_build_object('status', 'out', 'since', now(), 'show', false),
          'switching to "out" records the time');
select is(public.set_presence('in', true), jsonb_build_object('status', 'in', 'since', now(), 'show', true),
          'switching on and showing it in one go');
select throws_ok('select public.set_presence()', '22023', null, 'nothing to change: refused');
select throws_ok($$select public.set_presence('maybe')$$, '22023', null, 'a status other than in or out: refused');
select throws_ok($$select public.set_presence('')$$, '22023', null, 'an empty status: refused');
select throws_ok('select private.presence_cut(now())', '42501', null, 'the private helpers stay private');
reset role;
select results_eq(
  'select status, show_public, updated_at from public.presence where user_id = ''a0000000-0000-4000-8000-000000000001''',
  'select status, show_public, updated_at from before_master',
  'the switch changed nothing of anyone else (the Master''s row is as it was)');

-- An "in" from before the last 19:00 reads as "out" to its owner too, and switching on again starts a new "in".
alter table public.presence disable trigger presence_before_update;
update public.presence set status = 'in', updated_at = (select at from cut) - interval '1 minute'
  where user_id = 'a0000000-0000-4000-8000-000000000003';
alter table public.presence enable trigger presence_before_update;
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000003"}';
select is(public.me() -> 'presence' ->> 'status', 'out', 'switched on before 19:00 yesterday or today: the owner sees "out" too');
select is((public.me() -> 'presence' ->> 'since')::timestamptz, (select at from cut), '"out" since that 19:00');
select is(public.set_presence('in') ->> 'status', 'in', 'tapping the switch makes it "in" again');

-- A PhD whose password was right but who has not entered the email code: nothing changes.
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000004", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000004"}';
select throws_ok($$select public.set_presence('in')$$, '42501', null, 'before the email check, the switch is refused');
reset role;
select results_eq('select status from public.presence where user_id = ''a0000000-0000-4000-8000-000000000004''',
                  $$values ('out'::text)$$, 'and their status did not change');

-- A visitor cannot use the switch at all.
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select throws_ok($$select public.set_presence('in')$$, '42501', null, 'a visitor cannot run the switch');
reset role;

-- An ended login (graduated, MEM-3): the switch is refused even with a session that passed the email check.
update public.profiles set active = false where user_id = 'a0000000-0000-4000-8000-000000000003';
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000003"}';
select throws_ok($$select public.set_presence('out')$$, '42501', null, 'an ended login cannot switch');
reset role;

select * from finish();
rollback;
