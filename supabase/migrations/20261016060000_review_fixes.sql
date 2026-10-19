-- History: run once, in order, when setting up a new project. Functions defined
-- here are kept up to date in supabase/functions.sql; don't re-run this file to
-- change or repair them.
-- Phase 6: fixes from the review of the screens.
-- Paste this whole file into the Supabase SQL editor and run it once.

-- 1. "Marked by" always comes from the person's profile, never from what the
--    browser sends, so nobody can write someone else's name.
create or replace function public.set_override_name()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.set_by_name := (
    select coalesce(nullif(p.display_name, ''), nullif(p.full_name, ''), p.email)
    from public.profiles p where p.id = new.set_by
  );
  new.set_at := now();
  return new;
end;
$$;

drop trigger if exists deal_overrides_set_name on public.deal_overrides;
create trigger deal_overrides_set_name
  before insert or update on public.deal_overrides
  for each row execute function public.set_override_name();

-- 2. The deal activity summary can be asked for one deal, so the Accounts page
--    gets the same answers as the Activity screen however long the history.
drop function if exists public.deal_activity_summary();
drop function if exists public.deal_activity_summary(bigint);

-- One row per live deal: its last touch (call, email or meeting that has
-- happened), the first call or email after it last entered Demo Held, and
-- its next scheduled meeting or open task.
create or replace function public.deal_activity_summary(p_deal_id bigint default null)
returns table (
  deal_id bigint,
  last_touch_at timestamptz,
  last_touch_type text,
  last_touch_id bigint,
  last_touch_title text,
  last_touch_owner_id bigint,
  last_touch_direction text,
  last_touch_status text,
  last_touch_duration_ms bigint,
  last_touch_disposition text,
  demo_at timestamptz,
  first_call_or_email_after_demo_at timestamptz,
  next_meeting_at timestamptz,
  next_task_at timestamptz,
  touches_30d int
)
language sql
stable
set search_path = ''
as $$
  with deals as (
    select id from public.hubspot_deals where not archived and (p_deal_id is null or id = p_deal_id)
  ),
  deal_companies as (
    select l.from_id as deal_id, l.to_id as company_id
    from public.hubspot_associations l join deals d on d.id = l.from_id
    where l.from_type = 'deal' and l.to_type = 'company'
  ),
  related as (
    select d.id as deal_id, 'deal'::text as object_type, d.id as object_id from deals d
    union
    select deal_id, 'company', company_id from deal_companies
    union
    select l.from_id, 'contact', l.to_id
    from public.hubspot_associations l join deals d on d.id = l.from_id
    where l.from_type = 'deal' and l.to_type = 'contact'
    union
    select dc.deal_id, 'contact', l.from_id
    from deal_companies dc
    join public.hubspot_associations l on l.to_type = 'company' and l.to_id = dc.company_id and l.from_type = 'contact'
  ),
  deal_acts as (
    select distinct r.deal_id, a.type, a.id, a.occurred_at, a.title, a.owner_id, a.direction, a.status, a.duration_ms,
      a.details ->> 'disposition' as disposition
    from related r
    join public.hubspot_associations l on l.to_type = r.object_type and l.to_id = r.object_id
      and l.from_type in ('call', 'email', 'meeting', 'note', 'task')
    join public.hubspot_activities a on a.type = l.from_type and a.id = l.from_id and not a.archived
  ),
  last_touch as (
    select distinct on (deal_id) *
    from deal_acts
    where type in ('call', 'email', 'meeting') and occurred_at <= now()
    -- Ties (the same email logged twice at the same moment) are broken the
    -- same way every time, so every screen shows the same last touch.
    order by deal_id, occurred_at desc, type, id desc
  ),
  demo_entry as (
    select distinct on (deal_id) deal_id, entered_at
    from public.hubspot_deal_stage_history
    where stage_id = 'qualifiedtobuy'
    order by deal_id, entered_at desc
  ),
  -- The demo itself: the last meeting in the two days before the deal
  -- entered Demo Held. Reps often move the stage after following up, so the
  -- 24 hours run from the demo, or from the stage change if no meeting was logged.
  demo_anchor as (
    select e.deal_id,
      coalesce(
        (select max(a.occurred_at) from deal_acts a
          where a.deal_id = e.deal_id and a.type = 'meeting'
            and a.occurred_at <= e.entered_at and a.occurred_at >= e.entered_at - interval '2 days'),
        e.entered_at
      ) as at
    from demo_entry e
  ),
  followup as (
    select d.deal_id, d.at as demo_at, min(a.occurred_at) as at
    from demo_anchor d
    left join deal_acts a on a.deal_id = d.deal_id and a.type in ('call', 'email') and a.occurred_at > d.at
    group by d.deal_id, d.at
  ),
  upcoming as (
    select deal_id,
      min(occurred_at) filter (where type = 'meeting') as next_meeting_at,
      min(occurred_at) filter (where type = 'task' and coalesce(status, '') <> 'COMPLETED') as next_task_at
    from deal_acts
    where occurred_at > now()
    group by deal_id
  ),
  recent as (
    select deal_id, count(*)::int as n
    from deal_acts
    where type in ('call', 'email', 'meeting') and occurred_at > now() - interval '30 days' and occurred_at <= now()
    group by deal_id
  )
  select d.id,
    t.occurred_at, t.type, t.id, t.title, t.owner_id, t.direction, t.status, t.duration_ms, t.disposition,
    f.demo_at, f.at, u.next_meeting_at, u.next_task_at, coalesce(r.n, 0)
  from deals d
  left join last_touch t on t.deal_id = d.id
  left join followup f on f.deal_id = d.id
  left join upcoming u on u.deal_id = d.id
  left join recent r on r.deal_id = d.id
$$;

revoke all on function public.deal_activity_summary(bigint) from public, anon;
grant execute on function public.deal_activity_summary(bigint) to authenticated;

-- Calls (by outcome), emails and meetings for one deal since a time.
create or replace function public.deal_activity_counts(p_deal_id bigint, p_since timestamptz)
returns table (type text, disposition text, n int)
language sql
stable
set search_path = ''
as $$
  select a.type, a.details ->> 'disposition', count(distinct a.id)::int
  from public.hubspot_activities a
  join public.hubspot_associations l on l.from_type = a.type and l.from_id = a.id
  join public.deal_related_records(p_deal_id) r on r.object_type = l.to_type and r.object_id = l.to_id
  where not a.archived and a.type in ('call', 'email', 'meeting')
    and a.occurred_at > p_since and a.occurred_at <= now()
  group by a.type, a.details ->> 'disposition'
$$;

revoke all on function public.deal_activity_counts(bigint, timestamptz) from public, anon;
grant execute on function public.deal_activity_counts(bigint, timestamptz) to authenticated;

-- 3. Saving Settings in one transaction: everything is saved, or nothing is.
--    Runs as the caller, so the admin-only row-level security still applies.
create or replace function public.save_settings(p_forecast jsonb, p_funnel jsonb, p_rigor jsonb, p_team jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
  k text;
  v jsonb;
  changed int;
begin
  if not public.is_admin() then
    raise exception 'Only admins can change settings' using errcode = '42501';
  end if;

  for k, v in select * from (values ('forecast', p_forecast), ('funnel_baselines', p_funnel), ('rigor', p_rigor)) as t(key, value) loop
    update public.app_settings set value = v, updated_by = (select auth.uid()), updated_at = now() where key = k;
    get diagnostics changed = row_count;
    if changed <> 1 then
      raise exception 'Setting % could not be saved', k;
    end if;
  end loop;

  insert into public.team_members (hubspot_owner_id, full_name, display_name, email, role, ramp_start_month, updated_by, updated_at)
  select t.hubspot_owner_id, t.full_name, t.display_name, t.email, t.role, t.ramp_start_month, (select auth.uid()), now()
  from jsonb_to_recordset(coalesce(p_team, '[]'::jsonb))
    as t(hubspot_owner_id bigint, full_name text, display_name text, email text, role text, ramp_start_month date)
  on conflict (hubspot_owner_id) do update set
    full_name = excluded.full_name,
    display_name = excluded.display_name,
    email = coalesce(excluded.email, public.team_members.email),
    role = excluded.role,
    ramp_start_month = excluded.ramp_start_month,
    updated_by = excluded.updated_by,
    updated_at = excluded.updated_at;
end;
$$;

revoke all on function public.save_settings(jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.save_settings(jsonb, jsonb, jsonb, jsonb) to authenticated;
