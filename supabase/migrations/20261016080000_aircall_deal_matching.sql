-- History: run once, in order, when setting up a new project. Functions defined
-- here are kept up to date in supabase/functions.sql; don't re-run this file to
-- change or repair them.
-- Aircall calls on deals, counted once.
-- Paste this whole file into the Supabase SQL editor and run it once.
--
-- Rules (agreed with Yatharth, Oct 16):
-- 0. HubSpot sometimes holds the same call twice (same rep, same number, same
--    second). From Sept 2, nearly every call by Alex Ramirez and Raghu was
--    logged twice. The extra copy is marked duplicate_of and left out.
-- 1. A call in both Aircall and HubSpot is the same call. It's found by the
--    Aircall call ID HubSpot keeps, or else by the same phone number, within
--    two minutes of the call, by the same rep. The HubSpot copy is kept on
--    the deals HubSpot links it to, and the Aircall copy isn't added.
-- 2. A call only in Aircall goes on the deal whose contacts or company have
--    that phone number. When several deals share the number (a front desk or
--    a group's main line), it goes on the most recently worked one: open
--    deals first, then the latest HubSpot call, email or meeting.
-- 3. Calls from before the deal was created still go in its history.
-- 4. Calls that match no deal only count in the rep's calling numbers.

-- 1. Contacts' mobile numbers, and a fresh read of contacts and companies so
--    every number is in. The next HubSpot sync re-reads them (a few minutes).
alter table public.hubspot_contacts add column if not exists mobile_phone text;
alter table public.hubspot_activities add column if not exists duplicate_of bigint;
delete from public.sync_state where source = 'hubspot' and object in ('contact', 'company');

-- 2. The last ten digits of a phone number, ignoring formatting, a leading +1
--    and extensions ("x12"). Null if it has fewer than ten digits.
create or replace function public.phone_key(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when length(d) >= 10 then right(d, 10) end
  from (
    select regexp_replace(
      regexp_replace(coalesce(p, ''), '\s*(x|ext\.?|extension|#)\s*\d+\s*$', '', 'i'),
      '\D', '', 'g'
    ) as d
  ) s
$$;

create index if not exists hubspot_contacts_phone_key_idx on public.hubspot_contacts (public.phone_key(phone));
create index if not exists hubspot_contacts_mobile_key_idx on public.hubspot_contacts (public.phone_key(mobile_phone));
create index if not exists hubspot_companies_phone_key_idx on public.hubspot_companies (public.phone_key(phone));
create index if not exists aircall_calls_phone_key_idx on public.aircall_calls (public.phone_key(raw_digits));

create index if not exists hubspot_activities_duplicate_idx on public.hubspot_activities (duplicate_of) where duplicate_of is not null;

-- 3. Where each Aircall call belongs. Rebuilt after every sync.
create table if not exists public.aircall_call_matches (
  call_id bigint primary key,
  hubspot_call_id bigint,   -- the same call in HubSpot, if it's there
  matched_by text,          -- how that was found: 'aircall_id' or 'number_and_time'
  deal_id bigint,           -- the deal to add the Aircall copy to (only when HubSpot doesn't have it on a deal)
  updated_at timestamptz not null default now()
);
create index if not exists aircall_call_matches_deal_idx on public.aircall_call_matches (deal_id);
create index if not exists aircall_call_matches_hubspot_idx on public.aircall_call_matches (hubspot_call_id);

alter table public.aircall_call_matches enable row level security;
drop policy if exists "Logged-in users can read" on public.aircall_call_matches;
create policy "Logged-in users can read" on public.aircall_call_matches for select to authenticated using (true);
revoke all on public.aircall_call_matches from anon;
revoke insert, update, delete, truncate on public.aircall_call_matches from authenticated;
grant select on public.aircall_call_matches to authenticated;

-- Every record whose activity and phone numbers count for each live deal:
-- the deal, its company, its contacts and the company's contacts.
create or replace function public.all_deal_related_records()
returns table (deal_id bigint, object_type text, object_id bigint)
language sql
stable
set search_path = ''
as $$
  with deals as (
    select id from public.hubspot_deals where not archived
  ),
  deal_companies as (
    select l.from_id as deal_id, l.to_id as company_id
    from public.hubspot_associations l join deals d on d.id = l.from_id
    where l.from_type = 'deal' and l.to_type = 'company'
  )
  select d.id, 'deal'::text, d.id from deals d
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
$$;

drop function if exists public.refresh_aircall_call_matches();

create or replace function public.refresh_call_matches()
returns int
language plpgsql
set search_path = ''
as $$
declare
  n int;
  paired int;
begin
  -- The HubSpot and Aircall syncs can finish together; rebuild one at a time.
  perform pg_advisory_xact_lock(hashtext('refresh_call_matches'));

  -- HubSpot calls logged twice: keep the one with the Aircall ID (else the
  -- oldest record) and mark the others. Only changed rows are written.
  with keyed as (
    select a.id,
      first_value(a.id) over w as keep,
      row_number() over w as rn
    from public.hubspot_activities a
    where a.type = 'call' and not a.archived and a.occurred_at is not null
      and public.phone_key(case when upper(coalesce(a.direction, '')) = 'INBOUND' then a.details ->> 'from_number' else a.details ->> 'to_number' end) is not null
    window w as (
      partition by coalesce(a.owner_id, -1), upper(coalesce(a.direction, '')), a.occurred_at,
        public.phone_key(case when upper(coalesce(a.direction, '')) = 'INBOUND' then a.details ->> 'from_number' else a.details ->> 'to_number' end)
      order by (a.details ->> 'external_id') is null, a.id
    )
  ),
  wanted as (
    select c.id, k.keep, k.rn
    from public.hubspot_activities c
    left join keyed k on k.id = c.id
    where c.type = 'call'
  )
  update public.hubspot_activities a
  set duplicate_of = case when w.rn > 1 then w.keep end
  from wanted w
  where a.type = 'call' and a.id = w.id
    and a.duplicate_of is distinct from (case when w.rn > 1 then w.keep end);

  drop table if exists _calls, _hs, _twins, _pairs;

  create temp table _calls on commit drop as
    select c.id, c.started_at, coalesce(c.ended_at, c.started_at) as ended_at,
      public.phone_key(c.raw_digits) as k, lower(c.user_email) as email
    from public.aircall_calls c
    where c.started_at is not null;

  create temp table _hs on commit drop as
    select a.id, a.occurred_at, a.owner_id, a.details ->> 'external_id' as ext,
      public.phone_key(case when upper(coalesce(a.direction, '')) = 'INBOUND' then a.details ->> 'from_number' else a.details ->> 'to_number' end) as k
    from public.hubspot_activities a
    where a.type = 'call' and not a.archived and a.occurred_at is not null and a.duplicate_of is null;

  -- Same call by the Aircall call ID HubSpot keeps.
  create temp table _twins on commit drop as
    select distinct on (c.id) c.id as call_id, h.id as hubspot_call_id, 'aircall_id'::text as matched_by
    from _calls c join _hs h on h.ext = c.id::text
    order by c.id, h.id;

  -- Otherwise the same number, from two minutes before the call starts to two
  -- minutes after it ends (HubSpot may log either end), by the same rep when
  -- known. Aircall users are HubSpot owners with the same email.
  create temp table _pairs on commit drop as
    with owners as (
      select lower(email) as email, hubspot_owner_id as owner_id from public.team_members where email is not null
      union
      select lower(email), id from public.hubspot_owners where email is not null
    )
    select c.id as call_id, h.id as hubspot_call_id,
      least(abs(extract(epoch from h.occurred_at - c.started_at)), abs(extract(epoch from h.occurred_at - c.ended_at))) as gap
    from _calls c
    join _hs h on h.k = c.k
      and h.occurred_at >= c.started_at - interval '2 minutes'
      and h.occurred_at <= c.ended_at + interval '2 minutes'
    where c.k is not null
      and not exists (select 1 from _twins t where t.call_id = c.id or t.hubspot_call_id = h.id)
      and (
        h.owner_id is null
        or not exists (select 1 from owners o where o.email = c.email)
        or exists (select 1 from owners o where o.email = c.email and o.owner_id = h.owner_id)
      );

  -- One to one: pair calls that are each other's closest, set them aside, and
  -- repeat, so quick redials to one number each find their own HubSpot call.
  loop
    insert into _twins (call_id, hubspot_call_id, matched_by)
    select call_id, hubspot_call_id, 'number_and_time'
    from (
      select call_id, hubspot_call_id,
        row_number() over (partition by call_id order by gap, hubspot_call_id) as rc,
        row_number() over (partition by hubspot_call_id order by gap, call_id) as rh
      from _pairs
    ) r
    where rc = 1 and rh = 1;
    get diagnostics paired = row_count;
    exit when paired = 0;
    delete from _pairs p using _twins t where t.call_id = p.call_id or t.hubspot_call_id = p.hubspot_call_id;
  end loop;

  delete from public.aircall_call_matches where true;

  insert into public.aircall_call_matches (call_id, hubspot_call_id, matched_by, deal_id)
  with related as (
    select * from public.all_deal_related_records()
  ),
  -- HubSpot calls already on a deal (through the deal, a contact or the company).
  hs_on_deal as (
    select distinct l.from_id as hubspot_call_id
    from public.hubspot_associations l
    join related r on r.object_type = l.to_type and r.object_id = l.to_id
    join public.hubspot_activities a on a.type = 'call' and a.id = l.from_id and a.duplicate_of is null
    where l.from_type = 'call'
  ),
  deal_phones as (
    select distinct r.deal_id, k
    from related r
    join public.hubspot_contacts ct on r.object_type = 'contact' and ct.id = r.object_id and not ct.archived
    cross join lateral (values (public.phone_key(ct.phone)), (public.phone_key(ct.mobile_phone))) v(k)
    where k is not null
    union
    select r.deal_id, public.phone_key(co.phone)
    from related r
    join public.hubspot_companies co on r.object_type = 'company' and co.id = r.object_id and not co.archived
    where public.phone_key(co.phone) is not null
  ),
  -- How recently each deal was worked, from HubSpot calls, emails and meetings.
  worked as (
    select r.deal_id, max(a.occurred_at) as at
    from related r
    join public.hubspot_associations l on l.to_type = r.object_type and l.to_id = r.object_id and l.from_type in ('call', 'email', 'meeting')
    join public.hubspot_activities a on a.type = l.from_type and a.id = l.from_id and not a.archived and a.duplicate_of is null and a.occurred_at <= now()
    group by r.deal_id
  ),
  candidates as (
    select p.k, p.deal_id,
      d.stage_id not in ('closedwon', 'closedlost') as open,
      w.at as worked_at,
      d.created_at
    from deal_phones p
    join public.hubspot_deals d on d.id = p.deal_id
    left join worked w on w.deal_id = p.deal_id
  ),
  -- A shared number goes to the most recently worked deal, open deals first.
  by_phone as (
    select distinct on (c.id) c.id as call_id, x.deal_id
    from _calls c
    join candidates x on x.k = c.k
    order by c.id, x.open desc, x.worked_at desc nulls last, x.created_at desc nulls last, x.deal_id desc
  )
  select coalesce(t.call_id, p.call_id),
    t.hubspot_call_id,
    t.matched_by,
    -- Only add the Aircall copy when HubSpot doesn't already have the call on a deal.
    case when t.hubspot_call_id is null or not exists (select 1 from hs_on_deal h where h.hubspot_call_id = t.hubspot_call_id) then p.deal_id end
  from _twins t
  full join by_phone p on p.call_id = t.call_id;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Only the sync (with the secret key) rebuilds the matches.
revoke all on function public.refresh_call_matches() from public, anon, authenticated;
revoke all on function public.all_deal_related_records() from public, anon;
grant execute on function public.all_deal_related_records() to authenticated;

-- 4. Aircall-only calls on a deal, shaped like HubSpot calls. Their ids are
--    negative so they never clash with HubSpot's. Every answered call counts
--    as connected (voicemails included), as on Home.
create or replace function public.deal_aircall_calls(p_deal_id bigint default null)
returns table (deal_id bigint, call public.hubspot_activities)
language sql
stable
set search_path = ''
as $$
  with owners as (
    select lower(email) as email, hubspot_owner_id as owner_id from public.team_members where email is not null
    union
    select lower(email), id from public.hubspot_owners where email is not null
  )
  select m.deal_id,
    row(
      'call',
      -c.id,
      c.started_at,
      (select min(o.owner_id) from owners o where o.email = lower(c.user_email)),
      null,
      null,
      upper(c.direction),
      'COMPLETED',
      case when c.answered_at is not null then greatest(c.talk_s, 0)::bigint * 1000 end,
      jsonb_strip_nulls(jsonb_build_object(
        'source', 'aircall',
        'aircall_id', c.id::text,
        'disposition', case when c.answered_at is not null
          then 'f240bbac-87c9-4f6e-bf70-924b57d47db7'   -- Connected
          else '73a0d17f-1163-4015-bdd5-ec830791da20'   -- No answer
        end,
        case when c.direction = 'inbound' then 'from_number' else 'to_number' end, c.raw_digits,
        'recording_url', case when c.has_recording then 'aircall' end
      )),
      c.started_at,
      c.synced_at,
      false,
      c.synced_at,
      null
    )::public.hubspot_activities
  from public.aircall_call_matches m
  join public.aircall_calls c on c.id = m.call_id
  where m.deal_id is not null and (p_deal_id is null or m.deal_id = p_deal_id)
$$;

revoke all on function public.deal_aircall_calls(bigint) from public, anon;
grant execute on function public.deal_aircall_calls(bigint) to authenticated;

-- 5. The activity lookups again, now with Aircall-only calls.

create or replace function public.deal_activities(p_deal_id bigint, p_limit int default 50)
returns setof public.hubspot_activities
language sql
stable
set search_path = ''
as $$
  select * from (
    select distinct on (a.occurred_at, a.type, a.id) a.*
    from public.hubspot_activities a
    join public.hubspot_associations l on l.from_type = a.type and l.from_id = a.id
    join public.deal_related_records(p_deal_id) r on r.object_type = l.to_type and r.object_id = l.to_id
    where not a.archived and a.duplicate_of is null
    union all
    select (x.call).* from public.deal_aircall_calls(p_deal_id) x
  ) acts
  order by occurred_at desc nulls last, type, id
  limit greatest(1, least(p_limit, 500))
$$;

drop function if exists public.deal_activity_summary(bigint);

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
    join public.hubspot_activities a on a.type = l.from_type and a.id = l.from_id and not a.archived and a.duplicate_of is null
    union all
    select x.deal_id, (x.call).type, (x.call).id, (x.call).occurred_at, (x.call).title, (x.call).owner_id,
      (x.call).direction, (x.call).status, (x.call).duration_ms, (x.call).details ->> 'disposition'
    from public.deal_aircall_calls(p_deal_id) x
    join deals d on d.id = x.deal_id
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

create or replace function public.deal_activity_counts(p_deal_id bigint, p_since timestamptz)
returns table (type text, disposition text, n int)
language sql
stable
set search_path = ''
as $$
  with acts as (
    select distinct a.type, a.id, a.details ->> 'disposition' as disposition
    from public.hubspot_activities a
    join public.hubspot_associations l on l.from_type = a.type and l.from_id = a.id
    join public.deal_related_records(p_deal_id) r on r.object_type = l.to_type and r.object_id = l.to_id
    where not a.archived and a.duplicate_of is null and a.type in ('call', 'email', 'meeting')
      and a.occurred_at > p_since and a.occurred_at <= now()
    union all
    select (x.call).type, (x.call).id, (x.call).details ->> 'disposition'
    from public.deal_aircall_calls(p_deal_id) x
    where (x.call).occurred_at > p_since and (x.call).occurred_at <= now()
  )
  select type, disposition, count(*)::int from acts group by type, disposition
$$;

revoke all on function public.deal_activity_counts(bigint, timestamptz) from public, anon;
grant execute on function public.deal_activity_counts(bigint, timestamptz) to authenticated;

-- 6. Fill the matches now (empty until Aircall has synced).
select public.refresh_call_matches();
