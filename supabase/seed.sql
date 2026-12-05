-- Test data for the local database only (build context F1, Stage 3): a Master, a Submaster and two PhDs.
--
-- `supabase start` and `supabase db reset` load this file on the local database. Nothing sends it to a real
-- project: `supabase db push` leaves it out unless it is asked for with --include-seed, which must never be used.
--
-- The accounts have no password (they cannot sign in) and use example.com addresses, which can never receive
-- mail. Tests that need a sign-in give an account a password inside the test itself.

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change_token_new, email_change,
                        email_change_token_current, reauthentication_token, phone_change, phone_change_token)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email, '', now(),
       '{"provider": "email", "providers": ["email"]}', '{}', now(), now(),
       '', '', '', '', '', '', '', ''
from (values
  ('a0000000-0000-4000-8000-000000000001'::uuid, 'test-master@example.com'),
  ('a0000000-0000-4000-8000-000000000002'::uuid, 'test-submaster@example.com'),
  ('a0000000-0000-4000-8000-000000000003'::uuid, 'test-phd-1@example.com'),
  ('a0000000-0000-4000-8000-000000000004'::uuid, 'test-phd-2@example.com')
) as u (id, email);

insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
select u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       'email', now(), now()
from auth.users u
where u.id::text like 'a0000000-0000-4000-8000-00000000000_';

-- The PhD logins point at real member files, as they will in use (Part G creates the real ones at the launch).
insert into public.profiles (user_id, role, member_path, display_name, initials) values
  ('a0000000-0000-4000-8000-000000000001', 'master',    null,                             'Test Master',   'TM'),
  ('a0000000-0000-4000-8000-000000000002', 'submaster', 'members/2022/Anshuman Bera.txt', 'Anshuman Bera', 'AB'),
  ('a0000000-0000-4000-8000-000000000003', 'phd',       'members/2025/Sharan B.txt',      'Sharan B',      'SB'),
  ('a0000000-0000-4000-8000-000000000004', 'phd',       'members/2026/Hibathu Rahma.txt', 'Hibathu Rahma', 'HR');
