-- DB-4: the audit log accepts inserts through private.audit() only. Nobody, not the server functions' role, not the
-- table's owner, can change, delete or empty it.
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

-- entries already in the log (a local database that has been used) are left out of the counts below
create temporary table earlier as select coalesce(max(id), 0) as v from private.audit_log;
grant select on earlier to service_role;

insert into private.verified_sessions (session_id, user_id, until) values
  ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', now() + interval '1 day');
-- each verified session belongs to a live sign-in (Supabase Auth's own record of it, auth.sessions)
insert into auth.sessions (id, user_id, created_at, updated_at)
  select session_id, user_id, now(), now() from private.verified_sessions on conflict (id) do nothing;

-- Server functions (service_role, the secret key) write through audit().
set local role service_role;
set local request.jwt.claims to '{"role": "service_role"}';
select ok(private.audit('member.edit', 'members/2025/Sharan B.txt', '{"fields": ["About"]}',
                        'a0000000-0000-4000-8000-000000000003') > 0, 'a server function writes an entry through audit()');
select results_eq('select actor, actor_role, action, target from private.audit_log where id > (select v from earlier)',
  $$values ('a0000000-0000-4000-8000-000000000003'::uuid, 'phd'::public.member_role, 'member.edit'::text,
            'members/2025/Sharan B.txt'::text)$$,
  'the entry names the person and their role at that moment');
select throws_ok($$insert into private.audit_log (action) values ('forged')$$, '42501', null,
                 'service_role cannot insert directly, only through audit()');
select throws_ok($$update private.audit_log set action = 'changed'$$, '42501', null, 'service_role cannot change an entry');
select throws_ok('delete from private.audit_log', '42501', null, 'service_role cannot delete an entry');
select throws_ok('truncate private.audit_log', '42501', null, 'service_role cannot empty the log');

-- Someone signed in is always recorded as themselves, whatever actor is passed.
set local request.jwt.claims to '{"sub": "a0000000-0000-4000-8000-000000000002", "role": "service_role"}';
select ok(private.audit('role.change', null, null, 'a0000000-0000-4000-8000-000000000001') > 0,
          'a server function acting for a signed-in user writes an entry');
select results_eq($$select actor, actor_role from private.audit_log where action = 'role.change' and id > (select v from earlier)$$,
  $$values ('a0000000-0000-4000-8000-000000000002'::uuid, 'submaster'::public.member_role)$$,
  'a signed-in caller cannot write an entry in someone else''s name');

select throws_ok($$select private.audit('Bad Action!', null, null, null)$$, '23514', null,
                 'actions are short lowercase words');
select throws_ok($$select private.audit('x', null, jsonb_build_object('big', repeat('x', 9000)), null)$$, '23514', null,
                 'details are capped at 8 kB');

-- The table's owner (the migrations' role) is stopped too.
reset role;
select throws_ok($$update private.audit_log set action = 'changed'$$, '42501', null, 'the owner cannot change an entry');
select throws_ok('delete from private.audit_log', '42501', null, 'the owner cannot delete an entry');
select throws_ok('truncate private.audit_log', '42501', null, 'the owner cannot empty the log');
-- and even if someone granted the rights back, the triggers still refuse
grant update, delete, truncate on private.audit_log to postgres;
select throws_ok($$update private.audit_log set action = 'changed'$$, '42501',
                 'private.audit_log is append-only: UPDATE is not allowed', 'with the rights given back: the trigger refuses UPDATE');
select throws_ok('delete from private.audit_log', '42501',
                 'private.audit_log is append-only: DELETE is not allowed', 'with the rights given back: the trigger refuses DELETE');
select throws_ok('truncate private.audit_log', '42501',
                 'private.audit_log is append-only: TRUNCATE is not allowed', 'with the rights given back: the trigger refuses TRUNCATE');

-- The Master, signed in and verified, cannot touch it either.
set local role authenticated;
set local request.jwt.claims to
  '{"sub": "a0000000-0000-4000-8000-000000000001", "role": "authenticated", "session_id": "b0000000-0000-4000-8000-000000000001"}';
select throws_ok('select * from private.audit_log', '42501', null, 'the Master cannot read the log directly');
select throws_ok($$select private.audit('x', null, null, null)$$, '42501', null, 'the Master cannot write to it directly');
select throws_ok('delete from private.audit_log', '42501', null, 'the Master cannot delete from it');
reset role;

select is((select count(*)::integer from private.audit_log where id > (select v from earlier)), 2, 'both entries are still there');
select ok((select bool_and(at = now()) from private.audit_log where id > (select v from earlier)), 'entries carry the database''s own time');

select * from finish();
rollback;
