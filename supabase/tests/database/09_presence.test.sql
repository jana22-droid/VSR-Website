-- Status dots (PRES-2, PRES-4): a status not switched since the last 19:00 India time counts as "out", worked out
-- when it is read. The expected boundary is computed here in a second, independent way.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

-- the last 19:00 in India at or before now, computed differently from the function
create temporary table cut as
  select (date_trunc('day', (now() at time zone 'Asia/Kolkata') - interval '19 hours') + interval '19 hours')
         at time zone 'Asia/Kolkata' as at;
grant select on cut to anon;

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

select * from finish();
rollback;
