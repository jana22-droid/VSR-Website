-- Stage 5: status dots (build context D4, PRES-1 to PRES-5, H2-8).
--
-- * The table public.presence and the visitors' function public_presence() came in Stage 3. This adds the one place
--   where "switched on before the last 19:00 India time counts as out" (PRES-4) is worked out, so the public dots,
--   the user's own switch and the Profile page always agree.
-- * set_presence() is how the switch and "Show my status on the website" are changed through the gatekeeper
--   (PATCH /api/presence). Like forget_browser(), it first requires a session that passed the email check, and it
--   only ever touches the caller's own row (DB-3).
-- * me() and dashboard() now also return the caller's own status, so the switch shows the right colour at once.

-- 1. The 19:00 rule, in one place ------------------------------------------------------------------------------------
-- The last 19:00 India time at or before p_at.
create function private.presence_cut(p_at timestamptz) returns timestamptz
language sql immutable set search_path = '' as $$
  select (case when (p_at at time zone 'Asia/Kolkata')::time >= time '19:00'
               then (p_at at time zone 'Asia/Kolkata')::date
               else (p_at at time zone 'Asia/Kolkata')::date - 1 end
          + time '19:00') at time zone 'Asia/Kolkata';
$$;

-- What a stored status means now: "in" only if it was switched on at or after the last 19:00 India time; an "in" from
-- before then is "out" since that 19:00.
create function private.presence_now(p_status text, p_at timestamptz, out status text, out since timestamptz)
language sql stable set search_path = '' as $$
  select case when p_status = 'in' and p_at >= c.at then 'in' else 'out' end,
         case when p_status = 'in' and p_at < c.at then c.at else p_at end
  from (select private.presence_cut(now()) as at) c;
$$;

-- A login's own status as the switch and the Profile page show it: status, since, and "show on website".
create function private.presence_json(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('status', v.status, 'since', v.since, 'show', pr.show_public)
  from public.presence pr
  cross join lateral private.presence_now(pr.status, pr.updated_at) v
  where pr.user_id = p_user;
$$;

-- 2. Visitors: the same answer as before, now from the shared rule -----------------------------------------------------
create or replace function public.public_presence()
returns table (member_path text, is_master boolean, status text, since timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.member_path, p.role = 'master', v.status, v.since
  from public.profiles p
  join public.presence pr on pr.user_id = p.user_id
  cross join lateral private.presence_now(pr.status, pr.updated_at) v
  where p.active and pr.show_public;
$$;

-- 3. The switch (PRES-1) and "Show my status on the website" (PRES-3) ----------------------------------------------------
-- p_status: 'in' or 'out' (null: unchanged); p_show: true or false (null: unchanged). Switching the status, even to
-- the same one, records a new "since" (so "in" can be confirmed again after 19:00); changing only "show" keeps it.
create function public.set_presence(p_status text default null, p_show boolean default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not private.session_ok() then
    raise exception 'the email check is needed' using errcode = '42501';
  end if;
  if (p_status is null and p_show is null) or p_status not in ('in', 'out') then
    raise exception 'give the status (in or out) or whether to show it' using errcode = '22023';
  end if;
  update public.presence
     set status = coalesce(p_status, status), show_public = coalesce(p_show, show_public)
   where user_id = auth.uid();
  if not found then
    raise exception 'this login has no status' using errcode = 'P0002';
  end if;
  return private.presence_json(auth.uid());
end;
$$;

-- 4. me() and dashboard() also give the caller's own status --------------------------------------------------------------
create or replace function public.me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case
    when s.id is null or p.user_id is null then jsonb_build_object('state', 'gone')
    when v.until is null or v.until <= now() then jsonb_build_object('state', 'code')
    else jsonb_build_object('state', 'ok', 'role', p.role, 'name', p.display_name, 'initials', p.initials,
                            'member', p.member_path, 'until', v.until, 'presence', private.presence_json(p.user_id))
  end
  from (select auth.uid() as uid, (auth.jwt() ->> 'session_id')::uuid as sid) j
  left join auth.sessions s on s.id = j.sid and s.user_id = j.uid and (s.not_after is null or s.not_after > now())
  left join public.profiles p on p.user_id = j.uid and p.active
  left join private.verified_sessions v on v.session_id = j.sid and v.user_id = j.uid;
$$;

create or replace function public.dashboard(p_device text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_device bytea;
begin
  if not private.session_ok() then
    raise exception 'the email check is needed' using errcode = '42501';
  end if;
  if p_device is not null and p_device ~ '^[0-9a-f]{64}$' then
    v_device := decode(p_device, 'hex');
  end if;
  return jsonb_build_object(
    'presence', private.presence_json(auth.uid()),
    'account', jsonb_build_object('browsers', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'until', d.trusted_until,
                                          'seen', d.last_seen, 'current', coalesce(d.device_hash = v_device, false))
                       order by coalesce(d.device_hash = v_device, false) desc, d.last_seen desc nulls last)
      from private.trusted_devices d
      where d.user_id = auth.uid() and not d.revoked and d.trusted_until > now()), '[]'::jsonb)));
end;
$$;

-- 5. Who may run what -----------------------------------------------------------------------------------------------------
revoke all on function private.presence_cut(timestamptz), private.presence_now(text, timestamptz),
  private.presence_json(uuid), public.set_presence(text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.set_presence(text, boolean) to authenticated;
