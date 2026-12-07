-- Stage 6: editing and publishing (build context D5, PUB-1 to PUB-6; DASH-2 to DASH-4; NOTE-4; ROLE-5).
--
-- * The publish server functions (supabase/functions/publish and publish-status) call the srv_* functions below with
--   the secret key (role service_role). Nobody else may call them: not visitors, not signed-in users.
-- * Every publish is one public.publish_jobs row (the table came in Stage 3): "committing" while the function writes
--   to GitHub, then "building" (the commit is on GitHub; the website is being built), "live" (the website carries
--   it) or "failed". A job still "committing" after 10 minutes counts as failed (the function was stopped).
-- * Limits (PUB-5): 30 publishes and 40 photos an hour per person.
-- * Recent changes (DASH-2, DASH-3, ROLE-5): the Master and the Submaster see every publish, a PhD their own.
-- * The red dot for a failed publish (NOTE-4): from me(), until the person has seen it on the Profile page, published
--   again, or 7 days have passed.

-- 1. Changes to the tables ----------------------------------------------------------------------------------------------
-- Whether the person has seen this failed publish on the Profile page (so the red dot can go).
alter table public.publish_jobs
  add column alert_seen boolean not null default false,
  -- the server builds these from member files and content/pi; never a path outside the website's content
  add constraint publish_jobs_paths_shape check (
    array_to_string(paths, '/') !~ '[[:cntrl:]]' and pg_column_size(paths) <= 24000);
create index publish_jobs_created_idx on public.publish_jobs (created_at);  -- Recent changes, newest first

-- Photo uploads, for the hourly limit only (PUB-4, PUB-5). A row is removed after an hour, when the same person
-- uploads again; removing a login removes its rows.
create table private.photo_uploads (
  id      bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  at      timestamptz not null default now()
);
create index photo_uploads_user_at_idx on private.photo_uploads (user_id, at);
revoke all on private.photo_uploads from public, anon, authenticated, service_role;
alter table private.photo_uploads enable row level security, force row level security;
create policy no_direct_access on private.photo_uploads as restrictive for all to public using (false) with check (false);

-- 2. Small helpers ---------------------------------------------------------------------------------------------------------
-- A job as people see it: one still "committing" after 10 minutes was stopped, so it failed.
create function private.publish_status(p_status text, p_created timestamptz) returns text
language sql stable set search_path = '' as $$
  select case when p_status = 'committing' and p_created < now() - interval '10 minutes' then 'failed' else p_status end;
$$;

-- A verified, live session of an active login (the email check passed and has not run out).
create function private.verified(p_user uuid, p_session uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.live_session(p_user, p_session)
     and exists (select 1 from private.verified_sessions
                 where session_id = p_session and user_id = p_user and until > now());
$$;

-- One job, as the editor's "Live" chip and Recent changes show it.
create function private.publish_job_json(j public.publish_jobs, p_viewer uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', j.id, 'summary', j.summary, 'status', private.publish_status(j.status, j.created_at),
    'commit', j.commit_sha, 'at', j.created_at, 'mine', j.user_id is not distinct from p_viewer,
    'error', case when private.publish_status(j.status, j.created_at) = 'failed'
                  then coalesce(j.error, 'stopped') end);
$$;

-- Recent changes: up to 25 jobs before p_before (newest first), and whether there are more. The Master and the
-- Submaster see everyone's (ROLE-5), anyone else their own.
create function private.recent_changes(p_viewer uuid, p_before timestamptz) returns jsonb
language sql stable security definer set search_path = '' as $$
  with seen as (
    select j.id, j.created_at from public.publish_jobs j
    where (j.user_id = p_viewer
           or exists (select 1 from public.profiles p
                      where p.user_id = p_viewer and p.active and p.role in ('master', 'submaster')))
      and (p_before is null or j.created_at < p_before)
    order by j.created_at desc, j.id desc
    limit 26),
  shown as (select id from seen order by created_at desc, id desc limit 25)
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(private.publish_job_json(j, p_viewer) order by j.created_at desc, j.id desc)
                       from public.publish_jobs j where j.id in (select id from shown)), '[]'::jsonb),
    'more', (select count(*) from seen) > 25);
$$;

-- NOTE-4: the person's newest failed publish of the last 7 days, not seen on the Profile page and not followed by a
-- publish that worked.
create function private.publish_alert(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.publish_jobs f
    where f.user_id = p_user and f.created_at > now() - interval '7 days' and not f.alert_seen
      and private.publish_status(f.status, f.created_at) = 'failed'
      and not exists (select 1 from public.publish_jobs ok
                      where ok.user_id = p_user and ok.created_at > f.created_at
                        and ok.status in ('building', 'live')));
$$;

-- 3. For the publish server functions (secret key only) ---------------------------------------------------------------------
-- Who is publishing: role, member file and name, but only for a session that passed the email check (TFA-4).
-- "linked": the member files that have an active login (their "Show ID" is that person's own choice); only the
-- Master and the Submaster need it.
create function public.srv_publisher(p_user uuid, p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v public.profiles;
begin
  if not private.verified(p_user, p_session) then
    return jsonb_build_object('ok', false, 'reason', 'not_verified');
  end if;
  select * into v from public.profiles where user_id = p_user and active;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_verified');
  end if;
  return jsonb_build_object(
    'ok', true, 'role', v.role, 'member', v.member_path, 'name', v.display_name,
    'linked', case when v.role in ('master', 'submaster') then coalesce(
      (select jsonb_agg(p.member_path order by p.member_path) from public.profiles p
       where p.active and p.member_path is not null), '[]'::jsonb) else '[]'::jsonb end);
end;
$$;

-- A publish starts: within the limit of 30 an hour (PUB-5), a job is recorded and its id returned.
create function public.srv_publish_start(p_user uuid, p_summary text, p_paths text[]) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_count  integer;
  v_oldest timestamptz;
  v_id     uuid;
begin
  perform private.serialise(41004, p_user::text);
  if not exists (select 1 from public.profiles where user_id = p_user and active) then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  -- a job left "committing" (the function was stopped) is closed as failed
  update public.publish_jobs set status = 'failed', error = 'stopped'
   where user_id = p_user and status = 'committing' and created_at < now() - interval '10 minutes';
  select count(*), min(created_at) into v_count, v_oldest
    from public.publish_jobs where user_id = p_user and created_at > now() - interval '1 hour';
  if v_count >= 30 then
    return jsonb_build_object('ok', false, 'reason', 'limit',
                              'wait', greatest(1, ceil(extract(epoch from v_oldest + interval '1 hour' - now())))::integer);
  end if;
  insert into public.publish_jobs (user_id, summary, paths) values (p_user, p_summary, p_paths) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

-- A publish ends: "building" with its commit, or "failed" with a short reason (a word such as "changed" or
-- "refused"). Written to the audit log either way (PUB-2, ROLE-5).
create function public.srv_publish_done(p_job uuid, p_ok boolean, p_commit text, p_error text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v public.publish_jobs;
begin
  if p_ok and (p_commit is null or p_commit !~ '^[0-9a-f]{40}$') then
    raise exception 'a publish that worked has a commit' using errcode = '22023';
  end if;
  update public.publish_jobs
     set status = case when p_ok then 'building' else 'failed' end,
         commit_sha = case when p_ok then p_commit end,
         error = case when p_ok then null else left(coalesce(nullif(regexp_replace(p_error, '[^a-z_]', '', 'g'), ''), 'failed'), 40) end
   where id = p_job and status = 'committing'
  returning * into v;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  perform private.audit(case when p_ok then 'publish.committed' else 'publish.failed' end, v.summary,
                        jsonb_build_object('job', v.id, 'commit', v.commit_sha, 'files', cardinality(v.paths),
                                           'error', v.error), v.user_id);
  return jsonb_build_object('ok', true);
end;
$$;

-- Where a job stands, for its owner, the Master and the Submaster (others: "not found", as if it did not exist).
create function public.srv_publish_job(p_user uuid, p_session uuid, p_job uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v public.publish_jobs;
begin
  if not private.verified(p_user, p_session) then
    return jsonb_build_object('ok', false, 'reason', 'not_verified');
  end if;
  select j.* into v from public.publish_jobs j
   where j.id = p_job
     and (j.user_id = p_user or exists (select 1 from public.profiles p where p.user_id = p_user and p.active
                                                                       and p.role in ('master', 'submaster')));
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'job', private.publish_job_json(v, p_user));
end;
$$;

-- The website carries the job's commit (PUB-3).
create function public.srv_publish_live(p_job uuid) returns jsonb
language sql volatile security definer set search_path = '' as $$
  with done as (update public.publish_jobs set status = 'live' where id = p_job and status = 'building' returning 1)
  select jsonb_build_object('ok', exists (select 1 from done));
$$;

-- One photo upload, within the limit of 40 an hour (PUB-5: at most 10 in one publish, so 4 full publishes).
create function public.srv_photo_upload(p_user uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_count  integer;
  v_oldest timestamptz;
begin
  perform private.serialise(41005, p_user::text);
  if not exists (select 1 from public.profiles where user_id = p_user and active) then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  delete from private.photo_uploads where user_id = p_user and at <= now() - interval '1 hour';
  select count(*), min(at) into v_count, v_oldest from private.photo_uploads where user_id = p_user;
  if v_count >= 40 then
    return jsonb_build_object('ok', false, 'reason', 'limit',
                              'wait', greatest(1, ceil(extract(epoch from v_oldest + interval '1 hour' - now())))::integer);
  end if;
  insert into private.photo_uploads (user_id) values (p_user);
  return jsonb_build_object('ok', true);
end;
$$;

-- 4. For the signed-in user (through the gatekeeper, with their own token) ------------------------------------------------
-- "Show more" in Recent changes (DASH-4): the 25 before the given moment.
create function public.recent_changes(p_before timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.session_ok() then
    raise exception 'the email check is needed' using errcode = '42501';
  end if;
  if p_before is null then
    raise exception 'give the moment to list from' using errcode = '22023';
  end if;
  return private.recent_changes(auth.uid(), p_before);
end;
$$;

-- me(): also whether there is a failed publish to look at (NOTE-4).
create or replace function public.me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case
    when s.id is null or p.user_id is null then jsonb_build_object('state', 'gone')
    when v.until is null or v.until <= now() then jsonb_build_object('state', 'code')
    else jsonb_build_object('state', 'ok', 'role', p.role, 'name', p.display_name, 'initials', p.initials,
                            'member', p.member_path, 'until', v.until, 'presence', private.presence_json(p.user_id),
                            'alerts', jsonb_build_object('publish_failed', private.publish_alert(p.user_id)))
  end
  from (select auth.uid() as uid, (auth.jwt() ->> 'session_id')::uuid as sid) j
  left join auth.sessions s on s.id = j.sid and s.user_id = j.uid and (s.not_after is null or s.not_after > now())
  left join public.profiles p on p.user_id = j.uid and p.active
  left join private.verified_sessions v on v.session_id = j.sid and v.user_id = j.uid;
$$;

-- dashboard(): also Recent changes. Opening the Profile page shows a failed publish there, so its red dot goes
-- (NOTE-4); the job itself stays listed as "not published".
create or replace function public.dashboard(p_device text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_device bytea;
  v_alert  boolean;
begin
  if not private.session_ok() then
    raise exception 'the email check is needed' using errcode = '42501';
  end if;
  if p_device is not null and p_device ~ '^[0-9a-f]{64}$' then
    v_device := decode(p_device, 'hex');
  end if;
  v_alert := private.publish_alert(auth.uid());
  if v_alert then
    update public.publish_jobs set alert_seen = true
     where user_id = auth.uid() and not alert_seen and private.publish_status(status, created_at) = 'failed';
  end if;
  return jsonb_build_object(
    'presence', private.presence_json(auth.uid()),
    'changes', private.recent_changes(auth.uid(), null),
    'alerts', jsonb_build_object('publish_failed', v_alert),
    'account', jsonb_build_object('browsers', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'until', d.trusted_until,
                                          'seen', d.last_seen, 'current', coalesce(d.device_hash = v_device, false))
                       order by coalesce(d.device_hash = v_device, false) desc, d.last_seen desc nulls last)
      from private.trusted_devices d
      where d.user_id = auth.uid() and not d.revoked and d.trusted_until > now()), '[]'::jsonb)));
end;
$$;

-- 5. Who may run what -------------------------------------------------------------------------------------------------------
revoke all on function private.publish_status(text, timestamptz), private.verified(uuid, uuid),
  private.publish_job_json(public.publish_jobs, uuid), private.recent_changes(uuid, timestamptz),
  private.publish_alert(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.srv_publisher(uuid, uuid), public.srv_publish_start(uuid, text, text[]),
  public.srv_publish_done(uuid, boolean, text, text), public.srv_publish_job(uuid, uuid, uuid),
  public.srv_publish_live(uuid), public.srv_photo_upload(uuid), public.recent_changes(timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.srv_publisher(uuid, uuid), public.srv_publish_start(uuid, text, text[]),
  public.srv_publish_done(uuid, boolean, text, text), public.srv_publish_job(uuid, uuid, uuid),
  public.srv_publish_live(uuid), public.srv_photo_upload(uuid)
  to service_role;
grant execute on function public.recent_changes(timestamptz) to authenticated;
