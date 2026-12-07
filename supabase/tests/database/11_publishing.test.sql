-- Publishing (Stage 6, build context D5, PUB-2, PUB-3, PUB-5; DASH-2 to DASH-4; NOTE-4; ROLE-5): the functions the
-- publish server functions call with the secret key (who is publishing, a job's start and end, its "live" mark, the
-- hourly limits), and what a signed-in user sees (Recent changes, the red dot for a failed publish). Inside one test
-- everything happens at the same moment (the database clock stands still within a transaction), so passing time is
-- shown by setting stored times.
begin;
create extension if not exists pgtap with schema extensions;
select plan(67);

-- start from no jobs, no photo counts and no sign-ins (undone with the rest at the end)
delete from public.publish_jobs;
delete from private.photo_uploads;
delete from private.verified_sessions;

-- live sign-ins (Supabase Auth's own record) for everyone; the email check passed for all but the PhD Hibathu Rahma
insert into auth.sessions (id, user_id, created_at, updated_at) values
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', now(), now()),
  ('d0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', now(), now()),
  ('d0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003', now(), now()),
  ('d0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000004', now(), now());
insert into private.verified_sessions (session_id, user_id, until) values
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', now() + interval '1 day'),
  ('d0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', now() + interval '1 day'),
  ('d0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003', now() + interval '1 day');

create temporary table ids (k text primary key, id uuid);
grant select, insert on ids to service_role, authenticated;
create temporary table cut (at timestamptz);
grant select, insert on cut to authenticated;

-- 1. Who is publishing -----------------------------------------------------------------------------------------------
set local role service_role;
select is(public.srv_publisher('a0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000003'),
          jsonb_build_object('ok', true, 'role', 'phd', 'member', 'members/2025/Sharan B.txt', 'name', 'Sharan B',
                             'linked', '[]'::jsonb),
          'a PhD: role, own member file and name; no list of other logins');
select is(public.srv_publisher('a0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000002') -> 'linked',
          '["members/2022/Anshuman Bera.txt", "members/2025/Sharan B.txt", "members/2026/Hibathu Rahma.txt"]'::jsonb,
          'the Submaster also learns which member files have an active login (their "Show ID" is their own)');
select is(public.srv_publisher('a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001') ->> 'member',
          null, 'the Master has no member file');
select is(public.srv_publisher('a0000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000004'),
          jsonb_build_object('ok', false, 'reason', 'not_verified'), 'before the email check: refused');
select is(public.srv_publisher('a0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000004') ->> 'ok',
          'false', 'someone else''s session: refused');
select is(public.srv_publisher('a0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-00000000ffff') ->> 'ok',
          'false', 'a session that does not exist: refused');

-- 2. A publish that works: committing, then building, then live ------------------------------------------------------
insert into ids select 'a', (public.srv_publish_start('a0000000-0000-4000-8000-000000000003',
                                                      'Sharan B updated Sharan B (About)',
                                                      array['members/2025/Sharan B.txt']) ->> 'id')::uuid;
reset role;
select results_eq($$select status, summary, paths, commit_sha from public.publish_jobs where id = (select id from ids where k = 'a')$$,
                  $$values ('committing'::text, 'Sharan B updated Sharan B (About)'::text, array['members/2025/Sharan B.txt'], null::text)$$,
                  'the job is recorded as "committing"');
set local role service_role;
select is(public.srv_publish_done((select id from ids where k = 'a'), true, repeat('ab', 20), null),
          '{"ok": true}'::jsonb, 'the commit is on GitHub');
select is(public.srv_publish_done((select id from ids where k = 'a'), false, null, 'changed'),
          '{"ok": false}'::jsonb, 'a job ends only once');
select is(public.srv_publish_job('a0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000003',
                                 (select id from ids where k = 'a')) -> 'job',
          jsonb_build_object('id', (select id from ids where k = 'a'), 'summary', 'Sharan B updated Sharan B (About)',
                             'status', 'building', 'commit', repeat('ab', 20), 'at', now(), 'mine', true, 'error', null),
          'its owner sees it "building", with the commit');
select is(public.srv_publish_job('a0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000002',
                                 (select id from ids where k = 'a')) -> 'job' ->> 'mine',
          'false', 'the Submaster sees it too (not theirs)');
select is(public.srv_publish_job('a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001',
                                 (select id from ids where k = 'a')) ->> 'ok',
          'true', 'and so does the Master');
select is(public.srv_publish_live((select id from ids where k = 'a')), '{"ok": true}'::jsonb, 'the website carries it');
select is(public.srv_publish_live((select id from ids where k = 'a')), '{"ok": false}'::jsonb, 'marked live only once');
select is(public.srv_publish_job('a0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000003',
                                 (select id from ids where k = 'a')) -> 'job' ->> 'status',
          'live', 'now it is "live"');
select throws_ok($$select public.srv_publish_done((select id from ids where k = 'a'), true, 'not-a-commit', null)$$,
                 '22023', null, 'a publish that worked needs a real commit id');
reset role;
select results_eq($$select action, target, actor, details ->> 'commit', details ->> 'files' from private.audit_log
                    where details ->> 'job' = (select id::text from ids where k = 'a')$$,
                  $$values ('publish.committed'::text, 'Sharan B updated Sharan B (About)'::text,
                            'a0000000-0000-4000-8000-000000000003'::uuid, repeat('ab', 20), '1'::text)$$,
                  'the audit log records who published what, and the commit (PUB-2, ROLE-5)');

-- 3. A publish that fails ----------------------------------------------------------------------------------------------
set local role service_role;
insert into ids select 'f', (public.srv_publish_start('a0000000-0000-4000-8000-000000000003', 'Sharan B updated Sharan B (Photo)',
                                                      array['members/2025/Sharan B.jpg']) ->> 'id')::uuid;
select is(public.srv_publish_done((select id from ids where k = 'f'), false, repeat('ab', 20), 'chan
ged <b>'), '{"ok": true}'::jsonb,
          'the publish failed');
select is((public.srv_publish_job('a0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000003',
                                  (select id from ids where k = 'f')) -> 'job') - 'id' - 'at',
          jsonb_build_object('summary', 'Sharan B updated Sharan B (Photo)', 'status', 'failed', 'commit', null,
                             'mine', true, 'error', 'changedb'),
          'it is "failed", with no commit and only a plain word for the reason');
select is(public.srv_publish_job('a0000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000004',
                                 (select id from ids where k = 'f')) ->> 'reason',
          'not_verified', 'before the email check, no job is shown');
reset role;
select results_eq($$select action, details ->> 'error' from private.audit_log where details ->> 'job' = (select id::text from ids where k = 'f')$$,
                  $$values ('publish.failed'::text, 'changedb'::text)$$, 'the audit log records the failure too');
-- the other PhD cannot see Sharan B's jobs (as if they did not exist)
insert into private.verified_sessions (session_id, user_id, until) values
  ('d0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000004', now() + interval '1 day');
set local role service_role;
select is(public.srv_publish_job('a0000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000004',
                                 (select id from ids where k = 'a')),
          jsonb_build_object('ok', false, 'reason', 'not_found'), 'another PhD''s job: "not found"');
select is(public.srv_publish_job('a0000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000004',
                                 'e0000000-0000-4000-8000-000000000000') ->> 'reason',
          'not_found', 'a job that does not exist: "not found"');
reset role;

-- 4. A job the function never finished (it was stopped): failed after 10 minutes ----------------------------------------
insert into public.publish_jobs (id, user_id, summary, paths, created_at) values
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000004', 'Hibathu Rahma updated Hibathu Rahma (About)',
   array['members/2026/Hibathu Rahma.txt'], now() - interval '11 minutes'),
  ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000004', 'Hibathu Rahma updated Hibathu Rahma (From)',
   array['members/2026/Hibathu Rahma.txt'], now() - interval '9 minutes');
set local role service_role;
select is(public.srv_publish_job('a0000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000004',
                                 'e0000000-0000-4000-8000-000000000001') -> 'job' ->> 'error',
          'stopped', 'still "committing" after 11 minutes: shown as failed, "stopped"');
select is(public.srv_publish_job('a0000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000004',
                                 'e0000000-0000-4000-8000-000000000002') -> 'job' ->> 'status',
          'committing', 'after 9 minutes it may still be working');
select ok((public.srv_publish_start('a0000000-0000-4000-8000-000000000004', 'Hibathu Rahma updated Hibathu Rahma (Awards)',
                                    array['members/2026/Hibathu Rahma.txt']) ->> 'ok')::boolean, 'the next publish starts');
reset role;
select results_eq($$select status, error from public.publish_jobs where id = 'e0000000-0000-4000-8000-000000000001'$$,
                  $$values ('failed'::text, 'stopped'::text)$$, 'and the stopped one is closed as failed');
select results_eq($$select status from public.publish_jobs where id = 'e0000000-0000-4000-8000-000000000002'$$,
                  $$values ('committing'::text)$$, 'but not the one that may still be working');

-- 5. 30 publishes an hour (PUB-5) ------------------------------------------------------------------------------------------
delete from public.publish_jobs where user_id = 'a0000000-0000-4000-8000-000000000004';
insert into public.publish_jobs (user_id, summary, paths, status, created_at)
  select 'a0000000-0000-4000-8000-000000000004', 'Hibathu Rahma updated Hibathu Rahma (About)',
         array['members/2026/Hibathu Rahma.txt'], 'live', now() - interval '50 minutes' + i * interval '1 minute'
  from generate_series(0, 29) i;
set local role service_role;
select is(public.srv_publish_start('a0000000-0000-4000-8000-000000000004', 'Hibathu Rahma updated Hibathu Rahma (About)',
                                   array['members/2026/Hibathu Rahma.txt']),
          jsonb_build_object('ok', false, 'reason', 'limit', 'wait', 600),
          'the 31st publish in an hour waits until the oldest is an hour old (10 minutes here)');
reset role;
select is((select count(*)::integer from public.publish_jobs where user_id = 'a0000000-0000-4000-8000-000000000004'), 30,
          'and no job was recorded for it');
update public.publish_jobs set created_at = now() - interval '61 minutes'
 where user_id = 'a0000000-0000-4000-8000-000000000004' and created_at = now() - interval '50 minutes';
set local role service_role;
select ok((public.srv_publish_start('a0000000-0000-4000-8000-000000000004', 'Hibathu Rahma updated Hibathu Rahma (About)',
                                    array['members/2026/Hibathu Rahma.txt']) ->> 'ok')::boolean,
          'once one is more than an hour old, the next may start');
select is(public.srv_publish_start('a0000000-0000-4000-8000-000000000003', 'Sharan B updated Sharan B (About)',
                                   array['members/2025/Sharan B.txt']) ->> 'ok',
          'true', 'the limit is per person: Sharan B is not held back');
select throws_ok($$select public.srv_publish_start('a0000000-0000-4000-8000-000000000003', 'x', array['members/2025/a'||chr(10)||'b.txt'])$$,
                 '23514', null, 'a path with a control character is refused by the table');
select throws_ok($$select public.srv_publish_start('a0000000-0000-4000-8000-000000000003', '', array['members/2025/Sharan B.txt'])$$,
                 '23514', null, 'an empty summary is refused by the table');

-- 6. 40 photos an hour -------------------------------------------------------------------------------------------------------
select is((select count(*)::integer from generate_series(1, 40) g
           where (public.srv_photo_upload('a0000000-0000-4000-8000-000000000003') ->> 'ok')::boolean), 40,
          '40 photos in an hour are fine');
select is(public.srv_photo_upload('a0000000-0000-4000-8000-000000000003'),
          jsonb_build_object('ok', false, 'reason', 'limit', 'wait', 3600), 'the 41st waits an hour (all 40 were just now)');
select is(public.srv_photo_upload('a0000000-0000-4000-8000-000000000004') ->> 'ok', 'true', 'per person');
reset role;
update private.photo_uploads set at = now() - interval '61 minutes'
 where id in (select id from private.photo_uploads where user_id = 'a0000000-0000-4000-8000-000000000003' order by id limit 5);
set local role service_role;
select is(public.srv_photo_upload('a0000000-0000-4000-8000-000000000003') ->> 'ok', 'true',
          'an hour later there is room again');
reset role;
select is((select count(*)::integer from private.photo_uploads where user_id = 'a0000000-0000-4000-8000-000000000003'), 36,
          'and the counts older than an hour are gone');

-- 7. Recent changes (DASH-2, DASH-3, DASH-4, ROLE-5) ---------------------------------------------------------------------------
delete from public.publish_jobs;
insert into public.publish_jobs (user_id, summary, paths, status, created_at)
  select case when i % 3 = 0 then 'a0000000-0000-4000-8000-000000000002'::uuid
              else 'a0000000-0000-4000-8000-000000000004'::uuid end,
         format('Change %s', i), array['members/2026/Hibathu Rahma.txt'], 'live', now() - i * interval '1 minute'
  from generate_series(1, 30) i;
insert into public.publish_jobs (user_id, summary, paths, status, created_at) values
  ('a0000000-0000-4000-8000-000000000003', 'Sharan B updated Sharan B (About)', array['members/2025/Sharan B.txt'],
   'building', now() - interval '30 seconds');

set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000002", "role": "authenticated", "session_id": "d0000000-0000-4000-8000-000000000002"}';
select is(jsonb_array_length(public.dashboard() -> 'changes' -> 'items'), 25, 'the Submaster sees 25 at first');
select is(public.dashboard() -> 'changes' ->> 'more', 'true', 'with "Show more"');
select is(public.dashboard() -> 'changes' -> 'items' -> 0 ->> 'summary', 'Sharan B updated Sharan B (About)',
          'newest first, everyone''s (also a PhD''s)');
select is(public.dashboard() -> 'changes' -> 'items' -> 3 ->> 'mine', 'true', 'their own are marked as theirs');
insert into cut select (public.dashboard() -> 'changes' -> 'items' -> 24 ->> 'at')::timestamptz;
select is(jsonb_array_length(public.recent_changes((select at from cut)) -> 'items'), 6, '"Show more" gives the other 6');
select is(public.recent_changes((select at from cut)) ->> 'more', 'false', 'and then there are no more');
select is(public.recent_changes((select at from cut)) -> 'items' -> 0 ->> 'summary', 'Change 25',
          'continuing right after the last one shown');
select throws_ok('select public.recent_changes(null)', '22023', null, '"Show more" needs a starting point');

set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "d0000000-0000-4000-8000-000000000003"}';
select is(public.dashboard() -> 'changes',
          jsonb_build_object('items', jsonb_build_array(jsonb_build_object(
            'id', (select id from public.publish_jobs where summary = 'Sharan B updated Sharan B (About)'),
            'summary', 'Sharan B updated Sharan B (About)', 'status', 'building', 'commit', null,
            'at', now() - interval '30 seconds', 'mine', true, 'error', null)), 'more', false),
          'a PhD sees only their own (DASH-3)');
select is(jsonb_array_length(public.recent_changes(now()) -> 'items'), 1, 'also with "Show more"');

set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000001", "role": "authenticated", "session_id": "d0000000-0000-4000-8000-000000000001"}';
select is(jsonb_array_length(public.recent_changes(now() + interval '1 second') -> 'items'), 25,
          'the Master sees everyone''s, Submaster changes included (ROLE-5)');
reset role;

-- before the email check, or as a visitor: nothing
delete from private.verified_sessions where user_id = 'a0000000-0000-4000-8000-000000000004';
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000004", "role": "authenticated", "session_id": "d0000000-0000-4000-8000-000000000004"}';
select throws_ok('select public.recent_changes(now())', '42501', null, 'before the email check: refused');
reset role;
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select throws_ok('select public.recent_changes(now())', '42501', null, 'a visitor cannot list changes');
select throws_ok($$select public.srv_publish_start('a0000000-0000-4000-8000-000000000003', 'x', array['x'])$$, '42501', null,
                 'a visitor cannot start a publish');
reset role;
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "d0000000-0000-4000-8000-000000000003"}';
select throws_ok($$select public.srv_publish_live('e0000000-0000-4000-8000-000000000001')$$, '42501', null,
                 'a signed-in user cannot mark a job live');
select throws_ok($$update public.publish_jobs set alert_seen = true$$, '42501', null,
                 'nor change a job directly');
reset role;

-- 8. The red dot for a failed publish (NOTE-4) --------------------------------------------------------------------------------
delete from public.publish_jobs;
insert into public.publish_jobs (id, user_id, summary, paths, status, error, created_at) values
  ('e0000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000003', 'Sharan B updated Sharan B (About)',
   array['members/2025/Sharan B.txt'], 'live', null, now() - interval '3 hours'),
  ('e0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000003', 'Sharan B updated Sharan B (From)',
   array['members/2025/Sharan B.txt'], 'failed', 'refused', now() - interval '2 hours');
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "d0000000-0000-4000-8000-000000000003"}';
select is(public.me() -> 'alerts', '{"publish_failed": true}'::jsonb, 'a failed publish puts a red dot on the avatar');
reset role;
insert into public.publish_jobs (id, user_id, summary, paths, status, created_at) values
  ('e0000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-000000000003', 'Sharan B updated Sharan B (From)',
   array['members/2025/Sharan B.txt'], 'building', now() - interval '1 hour');
set local role authenticated;
select is(public.me() -> 'alerts' ->> 'publish_failed', 'false', 'publishing again with success takes it away');
reset role;
delete from public.publish_jobs where id = 'e0000000-0000-4000-8000-000000000012';
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000002", "role": "authenticated", "session_id": "d0000000-0000-4000-8000-000000000002"}';
select is(public.me() -> 'alerts' ->> 'publish_failed', 'false', 'someone else''s failed publish puts no dot on the Submaster');
select is(public.dashboard() -> 'alerts' ->> 'publish_failed', 'false', 'nor does it on their Profile page');
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000003", "role": "authenticated", "session_id": "d0000000-0000-4000-8000-000000000003"}';
select is(public.dashboard() -> 'alerts' ->> 'publish_failed', 'true', 'the Profile page shows it once');
select is(public.me() -> 'alerts' ->> 'publish_failed', 'false', 'after that, the dot is gone');
select is(public.dashboard() -> 'changes' -> 'items' -> 0 ->> 'error', 'refused', 'the job stays listed as not published, and why');
reset role;
update public.publish_jobs set alert_seen = false, created_at = now() - interval '8 days'
 where id = 'e0000000-0000-4000-8000-000000000011';
set local role authenticated;
select is(public.me() -> 'alerts' ->> 'publish_failed', 'false', 'a failure more than 7 days old puts no dot');
reset role;
insert into public.publish_jobs (user_id, summary, paths, created_at) values
  ('a0000000-0000-4000-8000-000000000003', 'Sharan B updated Sharan B (Awards)', array['members/2025/Sharan B.txt'],
   now() - interval '20 minutes');
set local role authenticated;
select is(public.me() -> 'alerts' ->> 'publish_failed', 'true', 'a publish that was stopped half-way counts as failed');
reset role;

-- 9. An ended login publishes nothing -----------------------------------------------------------------------------------------
update public.profiles set active = false where user_id = 'a0000000-0000-4000-8000-000000000003';
set local role service_role;
select is(public.srv_publisher('a0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000003') ->> 'reason',
          'not_verified', 'an ended login is refused, even with a verified session');
select is(public.srv_publish_start('a0000000-0000-4000-8000-000000000003', 'Sharan B updated Sharan B (About)',
                                   array['members/2025/Sharan B.txt']),
          jsonb_build_object('ok', false, 'reason', 'gone'), 'and cannot start a publish');
select is(public.srv_photo_upload('a0000000-0000-4000-8000-000000000003'),
          jsonb_build_object('ok', false, 'reason', 'gone'), 'or upload a photo');
reset role;

select * from finish();
rollback;
