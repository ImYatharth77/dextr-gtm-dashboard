-- History: run once, in order, when setting up a new project. Functions defined
-- here are kept up to date in supabase/functions.sql; don't re-run this file to
-- change or repair them.
-- Phase 5: activity lookups for the Activity and Accounts screens.
-- Paste this whole file into the Supabase SQL editor and run it once.
--
-- A deal's activity is everything logged on the deal, on its contacts, on
-- its company, or on any contact at its company (companies are matched by
-- domain in HubSpot, so a company's contacts belong to it).
-- These functions run as the caller, so row-level security still applies.

-- Every record whose activity counts for a deal.
create or replace function public.deal_related_records(p_deal_id bigint)
returns table (object_type text, object_id bigint)
language sql
stable
set search_path = ''
as $$
  with companies as (
    select to_id as id from public.hubspot_associations
    where from_type = 'deal' and from_id = p_deal_id and to_type = 'company'
  ),
  contacts as (
    select to_id as id from public.hubspot_associations
    where from_type = 'deal' and from_id = p_deal_id and to_type = 'contact'
    union
    select a.from_id from public.hubspot_associations a
    join companies c on a.to_type = 'company' and a.to_id = c.id
    where a.from_type = 'contact'
  )
  select 'deal', p_deal_id
  union all select 'company', id from companies
  union all select 'contact', id from contacts
$$;

-- Activities linked to a deal through any of its related records, newest
-- first, each listed once.
create or replace function public.deal_activities(p_deal_id bigint, p_limit int default 50)
returns setof public.hubspot_activities
language sql
stable
set search_path = ''
as $$
  select distinct on (a.occurred_at, a.type, a.id) a.*
  from public.hubspot_activities a
  join public.hubspot_associations l on l.from_type = a.type and l.from_id = a.id
  join public.deal_related_records(p_deal_id) r on r.object_type = l.to_type and r.object_id = l.to_id
  where not a.archived
  order by a.occurred_at desc nulls last, a.type, a.id
  limit greatest(1, least(p_limit, 500))
$$;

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

-- Emails logged per HubSpot owner since a given time (the Gmail check).
create or replace function public.emails_logged_since(p_since timestamptz)
returns table (owner_id bigint, emails int)
language sql
stable
set search_path = ''
as $$
  select owner_id, count(*)::int
  from public.hubspot_activities
  where type = 'email' and not archived and occurred_at >= p_since and owner_id is not null
  group by owner_id
$$;

revoke all on function public.deal_related_records(bigint) from public, anon;
revoke all on function public.deal_activities(bigint, int) from public, anon;
revoke all on function public.deal_activity_summary(bigint) from public, anon;
revoke all on function public.emails_logged_since(timestamptz) from public, anon;
grant execute on function public.deal_related_records(bigint) to authenticated;
grant execute on function public.deal_activities(bigint, int) to authenticated;
grant execute on function public.deal_activity_summary(bigint) to authenticated;
grant execute on function public.emails_logged_since(timestamptz) to authenticated;

-- Speeds up the joins above.
create index if not exists hubspot_associations_from_to_idx on public.hubspot_associations (from_type, to_type, to_id);
