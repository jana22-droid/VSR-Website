-- Structure: every table, policy, privilege and helper is as the build context says (C6, D11).
-- Run: npm run test:db (needs the local database: npm run db:start)
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

select set_eq(
  $$select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')$$,
  array['profiles', 'presence', 'application_forms', 'applications', 'availability_blocks', 'appointments',
        'publish_jobs'],
  'public holds exactly the tables of D11, and no views');

select set_eq(
  $$select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'private' and c.relkind in ('r', 'p', 'v', 'm', 'f')$$,
  array['trusted_devices', 'verified_sessions', 'second_factor_codes', 'sign_in_events', 'settings', 'audit_log',
        'sign_in_guard', 'photo_uploads'],
  'private holds exactly the security tables of D11 (and the sign-in pause of Stage 4, the photo count of Stage 6)');

select is_empty(
  $$select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private') and c.relkind = 'r'
      and not (c.relrowsecurity and c.relforcerowsecurity)$$,
  'row level security is enabled and forced on every table (DB-1)');

select is_empty(
  $$select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and not exists (select 1 from pg_policies p
                      where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'session_ok'
                        and p.permissive = 'RESTRICTIVE' and p.cmd = 'ALL' and p.roles = '{authenticated}'
                        and p.qual = '( SELECT private.session_ok() AS session_ok)'
                        and p.with_check = '( SELECT private.session_ok() AS session_ok)')$$,
  'every public table has the restrictive session_ok() policy (TFA-4)');

select is_empty(
  $$select tablename || '.' || policyname from pg_policies
    where schemaname = 'public' and permissive = 'PERMISSIVE' and roles <> '{authenticated}'$$,
  'no permissive policy lets visitors (anon) in');

select is_empty(
  $$select tablename || '.' || policyname from pg_policies
    where schemaname in ('public', 'private') and (qual = 'true' or with_check = 'true')$$,
  'no policy is simply "true"');

select is_empty(
  $$select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'private' and c.relkind = 'r'
      and not exists (select 1 from pg_policies p
                      where p.schemaname = 'private' and p.tablename = c.relname and p.policyname = 'no_direct_access'
                        and p.permissive = 'RESTRICTIVE' and p.roles = '{public}' and p.qual = 'false')$$,
  'every private table refuses direct access to everyone');

select is_empty(
  $$select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private') and c.relkind in ('r', 'S')
      and (has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate, references, trigger')
           or has_any_column_privilege('anon', c.oid, 'select, insert, update, references'))$$,
  'visitors (anon) hold no privilege on any table or sequence (DB-1)');

select set_eq(
  $$select c.relname || ':' || p.priv
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as p (priv)
    where n.nspname in ('public', 'private') and c.relkind in ('r', 'S')
      and has_table_privilege('authenticated', c.oid, p.priv)$$,
  array['profiles:SELECT', 'presence:SELECT',
        'application_forms:SELECT', 'application_forms:INSERT', 'application_forms:UPDATE', 'application_forms:DELETE',
        'availability_blocks:SELECT', 'availability_blocks:INSERT', 'availability_blocks:UPDATE',
        'availability_blocks:DELETE', 'publish_jobs:SELECT'],
  'signed-in users hold exactly these table privileges, none on private tables');

select set_eq(
  $$select c.relname || '.' || a.attname || ':' || p.priv
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) as p (priv)
    where n.nspname in ('public', 'private') and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
      and has_column_privilege('authenticated', c.oid, a.attnum, p.priv)
      and not has_table_privilege('authenticated', c.oid, p.priv)$$,
  array['applications.id:SELECT', 'applications.kind:SELECT', 'applications.applicant_name:SELECT',
        'applications.programme_line:SELECT', 'applications.status:SELECT', 'applications.created_at:SELECT',
        'applications.mailed_at:SELECT',
        'appointments.id:SELECT', 'appointments.name:SELECT', 'appointments.email:SELECT',
        'appointments.affiliation:SELECT', 'appointments.purpose:SELECT', 'appointments.requested_at:SELECT',
        'appointments.scheduled_at:SELECT', 'appointments.status:SELECT', 'appointments.pi_note:SELECT',
        'appointments.created_at:SELECT', 'appointments.updated_at:SELECT',
        'presence.status:UPDATE', 'presence.show_public:UPDATE'],
  'column privileges: no encrypted answers, no private-link hashes, and only status and show_public can be switched');

select ok(not has_schema_privilege('anon', 'private', 'usage') and has_schema_privilege('authenticated', 'private', 'usage')
          and not has_schema_privilege('anon', 'private', 'create')
          and not has_schema_privilege('authenticated', 'private', 'create')
          and not has_schema_privilege('anon', 'public', 'create')
          and not has_schema_privilege('authenticated', 'public', 'create'),
  'schemas: visitors cannot even look into private; nobody but the owner creates objects');

select set_eq(
  $$select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'execute')$$,
  array['public.public_presence()', 'public.open_form(p_kind text)'],
  'visitors can run exactly the two public functions');

select set_eq(
  $$select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and has_function_privilege('authenticated', p.oid, 'execute')$$,
  array['public.public_presence()', 'public.open_form(p_kind text)', 'public.badges()',
        'public.me()', 'public.dashboard(p_device text)', 'public.forget_browser(p_id bigint)',
        'public.set_presence(p_status text, p_show boolean)', 'public.recent_changes(p_before timestamp with time zone)',
        'private.session_ok()', 'private.my_role()', 'private.is_master()', 'private.is_admin()'],
  'signed-in users can run exactly these functions (not private.audit, no srv_ function)');

select set_eq(
  $$select n.nspname || '.' || p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and has_function_privilege('service_role', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute')$$,
  -- (public.badges: the secret key's role reaches everything anyway; the daily job may count with it later)
  array['private.audit', 'public.badges', 'public.srv_attempt_begin', 'public.srv_attempt_failed', 'public.srv_attempt_done',
        'public.srv_attempt_refused', 'public.srv_after_password', 'public.srv_code_store', 'public.srv_code_take', 'public.srv_code_accept',
        'public.srv_sign_out_everywhere',
        'public.srv_publisher', 'public.srv_publish_start', 'public.srv_publish_done', 'public.srv_publish_job',
        'public.srv_publish_live', 'public.srv_photo_upload'],
  'the server functions'' role can run exactly the audit, the red-dot counts, the sign-in and the publish functions (beyond what visitors can)');

select is_empty(
  $$select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'srv\_%'
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))$$,
  'no srv_ function can be run by visitors or signed-in users');

select set_eq(
  $$select n.nspname || '.' || p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prosecdef$$,
  array['private.session_ok', 'private.my_role', 'private.is_master', 'private.is_admin', 'private.audit',
        'public.public_presence', 'public.open_form',
        'private.live_session', 'private.password_changed', 'public.me', 'public.dashboard', 'public.forget_browser',
        'public.set_presence',
        'public.srv_attempt_begin', 'public.srv_attempt_failed', 'public.srv_attempt_done', 'public.srv_attempt_refused',
        'public.srv_after_password',
        'public.srv_code_store', 'public.srv_code_take', 'public.srv_code_accept', 'public.srv_sign_out_everywhere',
        'private.verified', 'private.recent_changes', 'private.publish_alert', 'public.recent_changes',
        'public.srv_publisher', 'public.srv_publish_start', 'public.srv_publish_done', 'public.srv_publish_job',
        'public.srv_publish_live', 'public.srv_photo_upload'],
  'exactly these functions run with the owner''s rights (security definer)');

select is_empty(
  $$select n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
      and not coalesce(p.proconfig @> array['search_path=""'], false)$$,
  'every function has an empty search_path (DB-2)');

select is_empty($$select extname from pg_extension where extname = 'pg_graphql'$$, 'GraphQL is off (DB-6)');

select has_index('public', 'profiles', 'one_master', 'one Master: unique partial index (ROLE-1)');
select has_index('public', 'profiles', 'one_submaster', 'at most one Submaster: unique partial index (ROLE-1)');

select is(
  (select count(*)::integer from private.settings where key in ('maintenance', 'booking', 'retention')), 3,
  'settings hold the maintenance switch, the booking rules (H2-9) and the retention periods (C12)');

select * from finish();
rollback;
