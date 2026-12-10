-- Every database function the dashboard uses, in its current version.
--
-- This file is the one place functions are defined. To change a function,
-- edit it here and run this whole file in the Supabase SQL editor. It is safe
-- to run any time and as often as you like: it only replaces functions and
-- never changes data. (The files in supabase/migrations set up tables and
-- schedules once, in order, on a new project; their function definitions are
-- history and must not be re-run.)
--
-- On a new project: run every file in supabase/migrations in order, then this
-- file, then any migration dated after it.

-- The three admins. Anyone else who gets an account starts as a member.
create or replace function public.bootstrap_admin_emails()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['yatharth@dextr.ai', 'angel@dextr.ai', 'sajid@dextr.ai']
$$;
revoke all on function public.bootstrap_admin_emails() from public, anon, authenticated;

-- Creates the profile row whenever a login is created (invite or dashboard).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, role)
  values (
    new.id,
    lower(new.email),
    case when lower(new.email) = any (public.bootstrap_admin_emails()) then 'admin' else 'member' end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- Keeps the profile email in step if someone's login email changes.
create or replace function public.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
  set email = lower(new.email), updated_at = now()
  where id = new.id;
  return new;
end;
$$;
revoke all on function public.handle_user_email_change() from public, anon, authenticated;

-- Used by later row-level security policies (settings, deal overrides).
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  )
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Starts a run, or returns null if one is already running. A run that has
-- been "running" for over 10 minutes crashed (Vercel stops functions after
-- 5), so it is closed as failed first.
create or replace function public.begin_sync_run(p_source text, p_trigger text, p_user uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id bigint;
begin
  update public.sync_runs
  set status = 'failed', finished_at = now(), error = coalesce(error, 'Stopped without finishing (timed out)')
  where source = p_source and status = 'running' and started_at < now() - interval '10 minutes';

  insert into public.sync_runs (source, trigger, triggered_by)
  values (p_source, p_trigger, p_user)
  on conflict do nothing
  returning id into new_id;

  return new_id;
end;
$$;
revoke all on function public.begin_sync_run(text, text, uuid) from public, anon, authenticated;

-- Calls POST <app_url>/api/sync/hubspot with the shared secret. The endpoint
-- answers straight away and runs the sync in the background.
create or replace function public.trigger_hubspot_sync()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  app_url text := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url');
  cron_secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret');
begin
  if app_url is null or cron_secret is null then
    raise exception 'Missing vault secret(s):%. Store them with vault.create_secret (see the top of supabase/migrations/20261016020000_sync_schedule.sql).',
      concat_ws(',', case when app_url is null then ' app_url' end, case when cron_secret is null then ' cron_secret' end);
  end if;
  return net.http_post(
    url := rtrim(app_url, '/') || '/api/sync/hubspot',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || cron_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  );
end;
$$;
revoke all on function public.trigger_hubspot_sync() from public, anon, authenticated;

-- Run the Aircall sync every 15 minutes too, two minutes after HubSpot's,
-- using the same vault values (app_url, cron_secret). Needs the schedule
-- file 20261016020000_sync_schedule.sql to have been run first.
create or replace function public.trigger_aircall_sync()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  app_url text := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url');
  cron_secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret');
begin
  if app_url is null or cron_secret is null then
    raise exception 'Missing vault secret(s):%. Store them with vault.create_secret (see the top of supabase/migrations/20261016020000_sync_schedule.sql).',
      concat_ws(',', case when app_url is null then ' app_url' end, case when cron_secret is null then ' cron_secret' end);
  end if;
  return net.http_post(
    url := rtrim(app_url, '/') || '/api/sync/aircall',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || cron_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  );
end;
$$;
revoke all on function public.trigger_aircall_sync() from public, anon, authenticated;

-- Call coaching, every 15 minutes: the app checks whether today's feedback is
-- due and collects finished batches (20261105000000_coaching.sql schedules it).
create or replace function public.trigger_coaching_run()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  app_url text := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url');
  cron_secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret');
begin
  if app_url is null or cron_secret is null then
    raise exception 'Missing vault secret(s):%. Store them with vault.create_secret (see the top of supabase/migrations/20261016020000_sync_schedule.sql).',
      concat_ws(',', case when app_url is null then ' app_url' end, case when cron_secret is null then ' cron_secret' end);
  end if;
  return net.http_post(
    url := rtrim(app_url, '/') || '/api/coaching/run',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || cron_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  );
end;
$$;
revoke all on function public.trigger_coaching_run() from public, anon, authenticated;

-- Suggested tickets, every 15 minutes: the app checks new customer emails for
-- things to act on (20261124010000_ticket_suggestions.sql schedules it).
create or replace function public.trigger_ticket_suggestions()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  app_url text := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url');
  cron_secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret');
begin
  if app_url is null or cron_secret is null then
    raise exception 'Missing vault secret(s):%. Store them with vault.create_secret (see the top of supabase/migrations/20261016020000_sync_schedule.sql).',
      concat_ws(',', case when app_url is null then ' app_url' end, case when cron_secret is null then ' cron_secret' end);
  end if;
  return net.http_post(
    url := rtrim(app_url, '/') || '/api/tickets/suggest',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || cron_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  );
end;
$$;
revoke all on function public.trigger_ticket_suggestions() from public, anon, authenticated;

-- Emails since p_since that belong to a customer in the CS Pipeline, with the
-- CS deals each one reaches: directly, through the deal's company, or through
-- a contact on the deal or its company.
-- - p_unchecked_only: only emails from outside Dextr that the job hasn't
--   handled (or whose check failed fewer than p_max_attempts times), oldest
--   first. What the job works through.
-- - p_deal_id: only that customer's emails, both directions, newest first.
--   The thread around an email, for Claude.
-- At most p_limit rows (and never over Supabase's 1,000).
-- Only the server calls it, with the secret key.
create or replace function public.cs_customer_emails(
  p_pipeline text,
  p_since timestamptz,
  p_deal_id bigint default null,
  p_unchecked_only boolean default false,
  p_max_attempts int default 3,
  p_limit int default 500
)
returns table (
  id bigint,
  occurred_at timestamptz,
  title text,
  body text,
  sender text,
  direct_deals bigint[],
  company_deals bigint[],
  contact_deals bigint[],
  suggestion_id bigint,
  attempts int
)
language sql
stable
set search_path = ''
as $$
  with cs as materialized (
    select d.id from public.hubspot_deals d
    where d.pipeline_id = p_pipeline and not d.archived and (p_deal_id is null or d.id = p_deal_id)
  ),
  deal_company as materialized (
    select l.from_id as deal_id, l.to_id as company_id
    from public.hubspot_associations l join cs on cs.id = l.from_id
    where l.from_type = 'deal' and l.to_type = 'company'
  ),
  deal_contact as materialized (
    select l.from_id as deal_id, l.to_id as contact_id
    from public.hubspot_associations l join cs on cs.id = l.from_id
    where l.from_type = 'deal' and l.to_type = 'contact'
    union
    select dc.deal_id, l.from_id
    from deal_company dc
    join public.hubspot_associations l on l.from_type = 'contact' and l.to_type = 'company' and l.to_id = dc.company_id
  ),
  emails as materialized (
    select a.id, a.occurred_at, lower(a.details ->> 'from') as sender, s.id as suggestion_id, s.attempts
    from public.hubspot_activities a
    left join public.ticket_suggestions s on s.email_id = a.id
    where a.type = 'email' and not a.archived and a.occurred_at >= p_since and a.occurred_at <= now()
      and (
        not p_unchecked_only
        or (
          coalesce(a.details ->> 'from', '') <> ''
          and lower(a.details ->> 'from') not like '%@dextr.ai%'
          and (s.id is null or (s.status = 'failed' and s.attempts < p_max_attempts))
        )
      )
  ),
  links as (
    select l.from_id as email_id, l.to_type, l.to_id
    from public.hubspot_associations l join emails e on e.id = l.from_id
    where l.from_type = 'email' and l.to_type in ('deal', 'company', 'contact')
  ),
  reach as (
    select x.email_id, 'deal' as via, cs.id as deal_id from links x join cs on x.to_type = 'deal' and cs.id = x.to_id
    union
    select x.email_id, 'company', dc.deal_id from links x join deal_company dc on x.to_type = 'company' and dc.company_id = x.to_id
    union
    select x.email_id, 'contact', dct.deal_id from links x join deal_contact dct on x.to_type = 'contact' and dct.contact_id = x.to_id
  ),
  picked as (
    select e.id, e.occurred_at, e.sender, e.suggestion_id, e.attempts,
      coalesce(array_agg(r.deal_id) filter (where r.via = 'deal'), '{}') as direct_deals,
      coalesce(array_agg(r.deal_id) filter (where r.via = 'company'), '{}') as company_deals,
      coalesce(array_agg(r.deal_id) filter (where r.via = 'contact'), '{}') as contact_deals
    from emails e join reach r on r.email_id = e.id
    group by e.id, e.occurred_at, e.sender, e.suggestion_id, e.attempts
    order by
      case when p_deal_id is null then e.occurred_at end asc,
      case when p_deal_id is not null then e.occurred_at end desc,
      e.id
    limit greatest(1, least(p_limit, 1000))
  )
  -- Bodies are read last, only for the rows returned.
  select p.id, p.occurred_at, a.title, a.body, p.sender, p.direct_deals, p.company_deals, p.contact_deals, p.suggestion_id, p.attempts
  from picked p join public.hubspot_activities a on a.type = 'email' and a.id = p.id
  order by
    case when p_deal_id is null then p.occurred_at end asc,
    case when p_deal_id is not null then p.occurred_at end desc,
    p.id
$$;
revoke all on function public.cs_customer_emails(text, timestamptz, bigint, boolean, int, int) from public, anon, authenticated;
grant execute on function public.cs_customer_emails(text, timestamptz, bigint, boolean, int, int) to service_role;

-- Whether an email belongs to a customer's CS deal: linked to the deal, its
-- company, or a contact on either. Checked before a ticket is made from it.
create or replace function public.email_reaches_deal(p_email bigint, p_deal bigint)
returns boolean
language sql
stable
set search_path = ''
as $$
  with links as (
    select l.to_type, l.to_id from public.hubspot_associations l where l.from_type = 'email' and l.from_id = p_email
  ),
  deal_company as (
    select l.to_id as company_id from public.hubspot_associations l where l.from_type = 'deal' and l.from_id = p_deal and l.to_type = 'company'
  ),
  deal_contact as (
    select l.to_id as contact_id from public.hubspot_associations l where l.from_type = 'deal' and l.from_id = p_deal and l.to_type = 'contact'
    union
    select l.from_id from public.hubspot_associations l join deal_company dc on l.from_type = 'contact' and l.to_type = 'company' and l.to_id = dc.company_id
  )
  select exists (select 1 from links where to_type = 'deal' and to_id = p_deal)
      or exists (select 1 from links x join deal_company dc on x.to_type = 'company' and x.to_id = dc.company_id)
      or exists (select 1 from links x join deal_contact dc on x.to_type = 'contact' and x.to_id = dc.contact_id)
$$;
revoke all on function public.email_reaches_deal(bigint, bigint) from public, anon, authenticated;
grant execute on function public.email_reaches_deal(bigint, bigint) to service_role;

-- The deal's owner or an admin may set or clear an override.
create or replace function public.can_override_deal(p_deal_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin() or exists (
    select 1
    from public.hubspot_deals d
    join public.hubspot_owners o on o.id = d.owner_id
    join public.profiles p on lower(p.email) = lower(o.email)
    where d.id = p_deal_id and p.id = (select auth.uid())
  )
$$;
revoke all on function public.can_override_deal(bigint) from public, anon;
grant execute on function public.can_override_deal(bigint) to authenticated;

-- The email addresses in a To or From field that are outside Dextr,
-- lower-cased. Fields hold one or more addresses, with or without names
-- ("Jane <jane@inn.com>; ops@inn.com").
create or replace function public.external_emails(p text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(distinct m[1]), '{}')
  from regexp_matches(lower(coalesce(p, '')), '([a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)+)', 'g') m
  where m[1] not like '%@dextr.ai'
$$;

-- What kind of incoming email a subject line says it is. Automatic answers
-- (out of office, auto-replies, bounces) and calendar responses come from the
-- right person but aren't written replies.
create or replace function public.email_is_automatic(p_subject text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_subject, '') ~* '(automatic reply|auto[- ]?reply|^auto:|out of (the )?office|\mooo\M|away from (the )?office|on (annual )?leave|undeliverable|delivery (status|failure)|mail delivery (failed|subsystem)|returned mail)'
$$;

create or replace function public.email_is_calendar_response(p_subject text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_subject, '') ~* '^\s*(accepted|declined|tentative(ly accepted)?|updated invitation|invitation|canceled event|cancelled event|new event|event (updated|canceled|cancelled))\s*(:|-)'
$$;

create or replace function public.email_is_meeting_accepted(p_subject text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_subject, '') ~* '^\s*(accepted|tentatively accepted)\s*:'
$$;

-- Emails each person sent outside Dextr since a time: emails to Dextr
-- addresses only, and emails received, don't count. For the Gmail check.
create or replace function public.emails_logged_since(p_since timestamptz)
returns table (owner_id bigint, emails int)
language sql
stable
set search_path = ''
as $$
  select owner_id, count(*)::int
  from public.hubspot_activities
  where type = 'email' and not archived and occurred_at >= p_since and owner_id is not null
    and direction = 'EMAIL' and cardinality(public.external_emails(details ->> 'to')) > 0
  group by owner_id
$$;
revoke all on function public.emails_logged_since(timestamptz) from public, anon;
grant execute on function public.emails_logged_since(timestamptz) to authenticated;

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


-- Reconnecting with a lost deal: "reconnected by" comes from the person's
-- profile and the time is now, whatever the browser sends.
create or replace function public.set_reconnect_name()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.reconnected_by := (select auth.uid());
  new.reconnected_by_name := (
    select coalesce(nullif(p.display_name, ''), nullif(p.full_name, ''), p.email)
    from public.profiles p where p.id = new.reconnected_by
  );
  new.reconnected_at := now();
  return new;
end;
$$;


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

  -- A section passed as null is left as it is, so each Settings tab saves on its own.
  for k, v in select * from (values ('forecast', p_forecast), ('funnel_baselines', p_funnel), ('rigor', p_rigor)) as t(key, value) where t.value is not null loop
    update public.app_settings set value = v, updated_by = (select auth.uid()), updated_at = now() where key = k;
    get diagnostics changed = row_count;
    if changed <> 1 then
      raise exception 'Setting % could not be saved', k;
    end if;
  end loop;

  if p_team is null then
    return;
  end if;
  -- email_check left out of a row (an older screen) keeps its current value, or on for someone new.
  insert into public.team_members (hubspot_owner_id, full_name, display_name, email, role, ramp_start_month, email_check, updated_by, updated_at)
  select t.hubspot_owner_id, t.full_name, t.display_name, t.email, t.role, t.ramp_start_month, coalesce(t.email_check, true), (select auth.uid()), now()
  from jsonb_to_recordset(p_team)
    as t(hubspot_owner_id bigint, full_name text, display_name text, email text, role text, ramp_start_month date, email_check boolean)
  on conflict (hubspot_owner_id) do update set
    full_name = excluded.full_name,
    display_name = excluded.display_name,
    email = coalesce(excluded.email, public.team_members.email),
    role = excluded.role,
    ramp_start_month = excluded.ramp_start_month,
    email_check = case when (select t.email_check from jsonb_to_recordset(p_team) as t(hubspot_owner_id bigint, email_check boolean) where t.hubspot_owner_id = excluded.hubspot_owner_id) is null then public.team_members.email_check else excluded.email_check end,
    updated_by = excluded.updated_by,
    updated_at = excluded.updated_at;
end;
$$;
revoke all on function public.save_settings(jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.save_settings(jsonb, jsonb, jsonb, jsonb) to authenticated;

create or replace function public.aircall_call_stats(p_start timestamptz, p_end timestamptz)
returns table (user_email text, calls bigint, connected bigint, talk_s bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    lower(c.user_email) as user_email,
    count(*) as calls,
    count(c.answered_at) as connected,
    coalesce(sum(case when c.answered_at is not null then greatest(c.talk_s, 0) end), 0) as talk_s
  from public.aircall_calls c
  where c.direction = 'outbound'
    and c.user_email is not null
    and c.started_at >= p_start
    and c.started_at < p_end
  group by lower(c.user_email);
$$;
revoke all on function public.aircall_call_stats(timestamptz, timestamptz) from public, anon;
grant execute on function public.aircall_call_stats(timestamptz, timestamptz) to authenticated;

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


-- Every record whose activity and phone numbers count for each live deal:
-- the deal, its company, its contacts and the company's contacts.
drop function if exists public.all_deal_related_records();

create or replace function public.all_deal_related_records(p_deal_id bigint default null)
returns table (deal_id bigint, object_type text, object_id bigint)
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
revoke all on function public.all_deal_related_records(bigint) from public, anon;
grant execute on function public.all_deal_related_records(bigint) to authenticated;

-- One deal's related records: the same rule as above, for one deal.
create or replace function public.deal_related_records(p_deal_id bigint)
returns table (object_type text, object_id bigint)
language sql
stable
set search_path = ''
as $$
  select r.object_type, r.object_id from public.all_deal_related_records(p_deal_id) r
$$;
revoke all on function public.deal_related_records(bigint) from public, anon;
grant execute on function public.deal_related_records(bigint) to authenticated;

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
      not coalesce(s.is_closed, false) as open,
      w.at as worked_at,
      d.created_at
    from deal_phones p
    join public.hubspot_deals d on d.id = p.deal_id
    -- Closed in its own pipeline: Closed Won or Lost in Sales, Handed to CS or Closed Lost in Onboarding.
    left join public.hubspot_stages s on s.id = d.stage_id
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
revoke all on function public.refresh_call_matches() from public, anon, authenticated;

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
revoke all on function public.deal_activities(bigint, int) from public, anon;
grant execute on function public.deal_activities(bigint, int) to authenticated;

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
  related as (
    select * from public.all_deal_related_records(p_deal_id)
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

-- Who can read the logs. To add someone, add their login email here and run
-- this file again (also add it to LOG_VIEWERS in src/lib/logs.ts).
create or replace function public.can_view_logs()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(lower(auth.jwt() ->> 'email') = any (array['yatharth@dextr.ai']), false)
$$;


-- The 15-minute scheduler as Supabase sees it: its recent runs, and the app's
-- answers to its calls. Lives outside the app's tables, so it is read through
-- this function, which only log viewers may call.
create or replace function public.debug_scheduler()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.can_view_logs() then
    raise exception 'Not allowed';
  end if;
  return jsonb_build_object(
    'jobs', (
      select coalesce(jsonb_agg(jsonb_build_object('name', j.jobname, 'schedule', j.schedule, 'active', j.active) order by j.jobname), '[]'::jsonb)
      from cron.job j
    ),
    'runs', (
      select coalesce(jsonb_agg(r order by r.start_time desc), '[]'::jsonb)
      from (
        select j.jobname as name, d.status, left(d.return_message, 300) as message, d.start_time, d.end_time
        from cron.job_run_details d
        join cron.job j on j.jobid = d.jobid
        where d.start_time > now() - interval '24 hours'
        order by d.start_time desc
        limit 60
      ) r
    ),
    'calls', (
      select coalesce(jsonb_agg(c order by c.created desc), '[]'::jsonb)
      from (
        select id, status_code, timed_out, left(error_msg, 300) as error, left(content, 300) as body, created
        from net._http_response
        order by created desc
        limit 40
      ) c
    )
  );
end;
$$;
revoke all on function public.debug_scheduler() from public, anon;
grant execute on function public.debug_scheduler() to authenticated;

create or replace function public.take_usage_snapshot()
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.usage_snapshots (day, db_bytes)
  values ((now() at time zone 'America/Los_Angeles')::date, pg_database_size(current_database()))
  on conflict (day) do update set db_bytes = excluded.db_bytes, taken_at = now();
$$;
revoke all on function public.take_usage_snapshot() from public, anon, authenticated;

-- Everything the usage panel shows, in one call.
create or replace function public.debug_usage()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  acts_total bigint;
  acts_30 bigint;
  calls_total bigint;
  calls_30 bigint;
begin
  if not public.can_view_logs() then
    raise exception 'Not allowed';
  end if;
  select count(*), count(*) filter (where occurred_at > now() - interval '30 days') into acts_total, acts_30 from public.hubspot_activities;
  select count(*), count(*) filter (where started_at > now() - interval '30 days') into calls_total, calls_30 from public.aircall_calls;
  return jsonb_build_object(
    'db_bytes', pg_database_size(current_database()),
    'limit_bytes', 500 * 1024 * 1024,
    'tables', (
      select coalesce(jsonb_agg(t order by t.bytes desc), '[]'::jsonb)
      from (
        select c.relname as name, pg_total_relation_size(c.oid) as bytes, greatest(c.reltuples, 0)::bigint as rows
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'
        order by pg_total_relation_size(c.oid) desc
        limit 12
      ) t
    ),
    'snapshots', (
      select coalesce(jsonb_agg(jsonb_build_object('day', s.day, 'db_bytes', s.db_bytes) order by s.day), '[]'::jsonb)
      from public.usage_snapshots s
      where s.day > current_date - 120
    ),
    -- New activity in the last 30 days, to estimate growth until there are
    -- enough daily snapshots.
    'activities', jsonb_build_object('total', acts_total, 'last_30_days', acts_30, 'bytes', pg_total_relation_size('public.hubspot_activities')),
    'associations_bytes', pg_total_relation_size('public.hubspot_associations'),
    'calls', jsonb_build_object('total', calls_total, 'last_30_days', calls_30, 'bytes', pg_total_relation_size('public.aircall_calls'))
  );
end;
$$;
revoke all on function public.debug_usage() from public, anon;
grant execute on function public.debug_usage() to authenticated;

-- Just the share of the 500 MB used, for the warning in the top bar.
create or replace function public.db_usage_share()
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.can_view_logs()
    then round(pg_database_size(current_database())::numeric / (500 * 1024 * 1024), 4)
  end
$$;
revoke all on function public.db_usage_share() from public, anon;
grant execute on function public.db_usage_share() to authenticated;


-- ---------- Added with the October review ----------

-- True for anyone with a dashboard profile. Read policies use it, so a login
-- the dashboard didn't create can't read CRM data even if sign-ups were
-- turned on in Supabase by mistake.
create or replace function public.is_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()))
$$;
revoke all on function public.is_member() from public, anon;
grant execute on function public.is_member() to authenticated;

-- True when this login sees the section (sales, delivery, customers):
-- admins see every section, members the ones ticked on Settings → Logins.
-- Read policies use it, matching the app's checks (lib/access.ts).
create or replace function public.has_section(p_section text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and (role = 'admin' or p_section = any (sections))
  )
$$;
revoke all on function public.has_section(text) from public, anon;
grant execute on function public.has_section(text) to authenticated;

-- True when this login sees any section at all. HubSpot and Aircall data
-- is shared by every section (Delivery and Customers show the sales deal's
-- history too), so it needs one; a login with none reads nothing.
create or replace function public.has_any_section()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and (role = 'admin' or cardinality(sections) > 0)
  )
$$;
revoke all on function public.has_any_section() from public, anon;
grant execute on function public.has_any_section() to authenticated;

-- Sync: replace a page of deals' stage history in one step, so nobody ever
-- sees a deal with its history half rewritten.
create or replace function public.sync_replace_stage_history(p_deal_ids bigint[], p_rows jsonb)
returns void
language sql
set search_path = ''
as $$
  delete from public.hubspot_deal_stage_history where deal_id = any (p_deal_ids);
  insert into public.hubspot_deal_stage_history (deal_id, stage_id, entered_at, source_type, updated_by_user_id)
  select r.deal_id, r.stage_id, r.entered_at, r.source_type, r.updated_by_user_id
  from jsonb_populate_recordset(null::public.hubspot_deal_stage_history, p_rows) r
  on conflict (deal_id, entered_at, stage_id) do nothing;
$$;
revoke all on function public.sync_replace_stage_history(bigint[], jsonb) from public, anon, authenticated;

-- Sync: replace a page of records' links in one step, so removed links
-- disappear without a moment where none are there.
create or replace function public.sync_replace_links(p_from_type text, p_from_ids bigint[], p_rows jsonb)
returns void
language sql
set search_path = ''
as $$
  delete from public.hubspot_associations where from_type = p_from_type and from_id = any (p_from_ids);
  insert into public.hubspot_associations (from_type, from_id, to_type, to_id)
  select r.from_type, r.from_id, r.to_type, r.to_id
  from jsonb_populate_recordset(null::public.hubspot_associations, p_rows) r
  on conflict do nothing;
$$;
revoke all on function public.sync_replace_links(text, bigint[], jsonb) from public, anon, authenticated;

-- Sync: when HubSpot merges records, archive the absorbed ones and move the
-- links pointing at them to the survivor, in one step. p_survivors maps each
-- absorbed id to its survivor: {"123": 456}.
create or replace function public.sync_absorb_merged(p_object text, p_survivors jsonb)
returns int
language plpgsql
set search_path = ''
as $$
declare
  absorbed bigint[] := array(select k::bigint from jsonb_object_keys(p_survivors) k);
  moved int;
begin
  if p_object = 'company' then
    update public.hubspot_companies set archived = true where id = any (absorbed);
  elsif p_object = 'contact' then
    update public.hubspot_contacts set archived = true where id = any (absorbed);
  elsif p_object = 'deal' then
    update public.hubspot_deals set archived = true where id = any (absorbed);
  else
    raise exception 'Unknown object %', p_object;
  end if;

  -- Links from other records (a call logged on the old contact) move to the survivor.
  insert into public.hubspot_associations (from_type, from_id, to_type, to_id)
  select a.from_type, a.from_id, a.to_type, (p_survivors ->> a.to_id::text)::bigint
  from public.hubspot_associations a
  where a.to_type = p_object and a.to_id = any (absorbed)
  on conflict do nothing;
  get diagnostics moved = row_count;

  delete from public.hubspot_associations where to_type = p_object and to_id = any (absorbed);
  -- The absorbed record's own links are replaced by the survivor's, which the sync re-reads.
  delete from public.hubspot_associations where from_type = p_object and from_id = any (absorbed);
  return moved;
end;
$$;
revoke all on function public.sync_absorb_merged(text, jsonb) from public, anon, authenticated;

-- Browser errors for the Logs page, written as the person who saw them. At
-- most 20 a minute per person, and the same message only once per 10 minutes,
-- so a script can't flood the logs.
create or replace function public.log_browser_error(p_message text, p_path text, p_digest text, p_detail jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  who text := lower(auth.jwt() ->> 'email');
  msg text := left(coalesce(p_message, ''), 1000);
begin
  if (select auth.uid()) is null or not public.is_member() or msg = '' then
    return false;
  end if;
  if (select count(*) from public.app_logs where source = 'browser' and user_email = who and at > now() - interval '1 minute') >= 20 then
    return false;
  end if;
  if exists (select 1 from public.app_logs where source = 'browser' and user_email = who and message = msg and at > now() - interval '10 minutes') then
    return false;
  end if;
  insert into public.app_logs (level, source, message, path, digest, user_email, detail)
  values ('error', 'browser', msg, left(p_path, 500), left(p_digest, 100), who,
    case when pg_column_size(p_detail) > 4096 then jsonb_build_object('note', 'detail too large, cut') else coalesce(p_detail, '{}'::jsonb) end);
  return true;
end;
$$;
revoke all on function public.log_browser_error(text, text, text, jsonb) from public, anon;
grant execute on function public.log_browser_error(text, text, text, jsonb) to authenticated;


-- The chat panel's usage for the Logs page: how many questions and how many
-- people, never what was asked. Log viewers only.
create or replace function public.chat_usage(p_since timestamptz)
returns table (questions bigint, people bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- plpgsql, so this file can be run before the chat tables exist.
  if not public.can_view_logs() then
    return;
  end if;
  return query
    select count(*), count(distinct c.user_id)
    from public.chat_messages m
    join public.chat_conversations c on c.id = m.conversation_id
    where m.role = 'user' and m.created_at >= p_since;
end;
$$;
revoke all on function public.chat_usage(timestamptz) from public, anon;
grant execute on function public.chat_usage(timestamptz) to authenticated;


-- Email activity per person between two times, for Home: emails sent outside
-- Dextr, how many different outside people they went to, how many of the
-- people they emailed (in the period or the 30 days before) wrote back, and
-- meeting invitations accepted by outside people. Automatic answers and
-- calendar responses aren't replies; internal emails don't count.
drop function if exists public.email_stats(timestamptz, timestamptz);
create or replace function public.email_stats(p_start timestamptz, p_end timestamptz)
returns table (owner_id bigint, sent int, people int, replied int, accepted int)
language sql
stable
set search_path = ''
as $$
  with e as (
    select a.owner_id, a.direction, a.occurred_at, a.title,
           public.external_emails(a.details ->> 'to') as ext_to, public.external_emails(a.details ->> 'from') as ext_from
    from public.hubspot_activities a
    where a.type = 'email' and not a.archived and a.owner_id is not null
      and a.occurred_at >= p_start - interval '30 days' and a.occurred_at < p_end
  ),
  emailed as (
    select distinct e.owner_id, x as address from e, unnest(e.ext_to) x where e.direction = 'EMAIL'
  ),
  cur as (select * from e where e.occurred_at >= p_start),
  replies as (
    select cur.owner_id, f as address
    from cur, unnest(cur.ext_from) f
    where cur.direction = 'INCOMING_EMAIL'
      and not public.email_is_automatic(cur.title) and not public.email_is_calendar_response(cur.title)
      and exists (select 1 from emailed m where m.owner_id = cur.owner_id and m.address = f)
  )
  select
    o.owner_id,
    (select count(*) from cur where cur.owner_id = o.owner_id and cur.direction = 'EMAIL' and cardinality(cur.ext_to) > 0)::int,
    (select count(distinct x) from cur, unnest(cur.ext_to) x where cur.owner_id = o.owner_id and cur.direction = 'EMAIL')::int,
    (select count(distinct r.address) from replies r where r.owner_id = o.owner_id)::int,
    (select count(*) from cur where cur.owner_id = o.owner_id and cur.direction = 'INCOMING_EMAIL' and cardinality(cur.ext_from) > 0 and public.email_is_meeting_accepted(cur.title))::int
  from (select distinct owner_id from cur) o
$$;
revoke all on function public.email_stats(timestamptz, timestamptz) from public, anon;
grant execute on function public.email_stats(timestamptz, timestamptz) to authenticated;

-- The deal an activity belongs to: one it's logged on directly, else a deal
-- of the contact or company it's logged on (open deals first, newest first).
create or replace function public.activity_deal(p_type text, p_id bigint)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('id', d.id, 'name', d.name)
  from public.hubspot_deals d
  left join public.hubspot_stages s on s.id = d.stage_id
  where not d.archived and d.id in (
    select a.to_id from public.hubspot_associations a where a.from_type = p_type and a.from_id = p_id and a.to_type = 'deal'
    union
    select l.from_id
    from public.hubspot_associations a
    join public.hubspot_associations l on l.from_type = 'deal' and l.to_type = a.to_type and l.to_id = a.to_id
    where a.from_type = p_type and a.from_id = p_id and a.to_type in ('contact', 'company')
  )
  order by coalesce(s.is_closed, false), d.created_at desc
  limit 1
$$;
revoke all on function public.activity_deal(text, bigint) from public, anon;
grant execute on function public.activity_deal(text, bigint) to authenticated;

-- One person's activity between two times, for the assistant: totals, a
-- count per Pacific day, and the latest calls (Aircall), emails sent outside
-- Dextr and meetings, each with its deal. Internal emails don't count, and
-- replies are only from people this person emailed (as in email_stats).
create or replace function public.person_activity(p_owner_id bigint, p_user_email text, p_start timestamptz, p_end timestamptz)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with acts as (
    select a.type, a.id, a.occurred_at, a.title, a.direction, a.status,
           public.external_emails(a.details ->> 'to') as ext_to, public.external_emails(a.details ->> 'from') as ext_from
    from public.hubspot_activities a
    where a.owner_id = p_owner_id and not a.archived and a.type in ('email', 'meeting')
      and a.occurred_at >= p_start and a.occurred_at < p_end
  ),
  sent as (select * from acts where type = 'email' and direction = 'EMAIL' and cardinality(ext_to) > 0),
  -- Replies: emails from someone this person emailed in the period or the 30 days before.
  emailed as (
    select distinct x as address
    from public.hubspot_activities a, unnest(public.external_emails(a.details ->> 'to')) x
    where a.owner_id = p_owner_id and not a.archived and a.type = 'email' and a.direction = 'EMAIL'
      and a.occurred_at >= p_start - interval '30 days' and a.occurred_at < p_end
  ),
  received as (
    select * from acts
    where type = 'email' and direction = 'INCOMING_EMAIL'
      and not public.email_is_automatic(title) and not public.email_is_calendar_response(title)
      and exists (select 1 from emailed m where m.address = any (acts.ext_from))
  ),
  accepted as (
    select * from acts
    where type = 'email' and direction = 'INCOMING_EMAIL' and cardinality(ext_from) > 0 and public.email_is_meeting_accepted(title)
  ),
  meetings as (select * from acts where type = 'meeting'),
  calls as (
    select c.id, c.started_at, c.answered_at, greatest(coalesce(c.talk_s, 0), 0) as talk_s, m.deal_id, m.hubspot_call_id
    from public.aircall_calls c
    left join public.aircall_call_matches m on m.call_id = c.id
    where p_user_email is not null and lower(c.user_email) = lower(p_user_email) and c.direction = 'outbound'
      and c.started_at >= p_start and c.started_at < p_end
  ),
  days as (
    select day,
           sum(calls)::int as calls, sum(connected)::int as connected, sum(talk_s)::int as talk_s,
           sum(sent)::int as emails_sent, sum(received)::int as replies_received, sum(accepted)::int as meetings_accepted, sum(meetings)::int as meetings
    from (
      select (started_at at time zone 'America/Los_Angeles')::date as day, 1 as calls, (answered_at is not null)::int as connected, case when answered_at is not null then talk_s else 0 end as talk_s, 0 as sent, 0 as received, 0 as accepted, 0 as meetings from calls
      union all select (occurred_at at time zone 'America/Los_Angeles')::date, 0, 0, 0, 1, 0, 0, 0 from sent
      union all select (occurred_at at time zone 'America/Los_Angeles')::date, 0, 0, 0, 0, 1, 0, 0 from received
      union all select (occurred_at at time zone 'America/Los_Angeles')::date, 0, 0, 0, 0, 0, 1, 0 from accepted
      union all select (occurred_at at time zone 'America/Los_Angeles')::date, 0, 0, 0, 0, 0, 0, 1 from meetings
    ) x
    group by day
  )
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'calls', (select count(*) from calls),
      'connected', (select count(*) from calls where answered_at is not null),
      'talk_s', (select coalesce(sum(talk_s) filter (where answered_at is not null), 0) from calls),
      'emails_sent', (select count(*) from sent),
      'people_emailed', (select count(distinct x) from sent, unnest(sent.ext_to) x),
      'replies_received', (select count(*) from received),
      'people_replied', (select count(distinct f) from received, unnest(received.ext_from) f where f in (select address from emailed)),
      'meetings_accepted', (select count(*) from accepted),
      'meetings', (select count(*) from meetings)
    ),
    'by_day', coalesce((select jsonb_agg(to_jsonb(days) order by day) from days), '[]'),
    'emails_sent', coalesce((select jsonb_agg(jsonb_build_object('at', occurred_at, 'subject', title, 'to', ext_to, 'deal', public.activity_deal('email', id)) order by occurred_at desc) from (select * from sent order by occurred_at desc limit 40) s), '[]'),
    'calls', coalesce((select jsonb_agg(jsonb_build_object('at', started_at, 'connected', answered_at is not null, 'talk_s', talk_s,
                         'deal', coalesce((select jsonb_build_object('id', d.id, 'name', d.name) from public.hubspot_deals d where d.id = c.deal_id), case when c.hubspot_call_id is not null then public.activity_deal('call', c.hubspot_call_id) end)) order by started_at desc)
                       from (select * from calls order by started_at desc limit 40) c), '[]'),
    'replies', coalesce((select jsonb_agg(jsonb_build_object('at', occurred_at, 'subject', title, 'from', ext_from, 'deal', public.activity_deal('email', id)) order by occurred_at desc) from (select * from received order by occurred_at desc limit 30) r), '[]'),
    'meetings', coalesce((select jsonb_agg(jsonb_build_object('at', occurred_at, 'title', title, 'outcome', status, 'deal', public.activity_deal('meeting', id)) order by occurred_at desc) from (select * from meetings order by occurred_at desc limit 20) m), '[]')
  )
$$;
revoke all on function public.person_activity(bigint, text, timestamptz, timestamptz) from public, anon;
grant execute on function public.person_activity(bigint, text, timestamptz, timestamptz) to authenticated;

-- GTM → Activity: everything the chosen people did between two times, newest
-- first, one page at a time, with a count per person and type for the whole
-- range. The same rules as the rest of GTM:
-- - Calls: HubSpot calls, plus Aircall calls HubSpot doesn't have (an Aircall
--   call also in HubSpot shows once, as the HubSpot call). HubSpot's second
--   copies (duplicate_of) are left out.
-- - Emails: sent to someone outside Dextr, or replies: received from someone
--   the person emailed in the range or the 30 days before (as in email_stats),
--   not an automatic reply or a calendar notice. Newsletters, warm-up mail and
--   emails only between Dextr addresses are left out.
-- - Meetings and notes by when they happened; tasks by when they were created.
-- - With a deal: only activity on that deal, its contacts or its company (as
--   on the deal's timeline), and Aircall calls matched to it.
-- p_types filters the list, not the counts, so the counts show every type.
create or replace function public.gtm_activity(
  p_owner_ids bigint[],
  p_start timestamptz,
  p_end timestamptz,
  p_types text[] default null,
  p_deal_id bigint default null,
  p_limit int default 50,
  p_offset int default 0
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with owners as (
    select lower(email) as email, hubspot_owner_id as owner_id from public.team_members where email is not null
    union
    select lower(email), id from public.hubspot_owners where email is not null
  ),
  related as (
    select r.object_type, r.object_id from public.deal_related_records(p_deal_id) r where p_deal_id is not null
  ),
  hs as materialized (
    select a.type, a.id,
           case when a.type = 'task' then coalesce(a.hs_created_at, a.occurred_at) else a.occurred_at end as at,
           a.owner_id, a.title, a.direction, a.status, a.duration_ms,
           a.details ->> 'disposition' as disposition,
           case when a.type = 'task' then a.occurred_at end as due_at,
           case when a.type = 'note' then left(regexp_replace(coalesce(a.body, ''), '\s+', ' ', 'g'), 200) end as snippet,
           case when a.type = 'email' and a.direction = 'INCOMING_EMAIL' then public.external_emails(a.details ->> 'from')
                when a.type = 'email' then public.external_emails(a.details ->> 'to') end as people
    from public.hubspot_activities a
    where not a.archived and a.duplicate_of is null and a.owner_id = any (p_owner_ids)
      and (
        (a.type <> 'task' and a.occurred_at >= p_start and a.occurred_at < p_end)
        or (a.type = 'task' and coalesce(a.hs_created_at, a.occurred_at) >= p_start and coalesce(a.hs_created_at, a.occurred_at) < p_end)
      )
      and (p_deal_id is null or exists (
        select 1 from public.hubspot_associations l join related r on r.object_type = l.to_type and r.object_id = l.to_id
        where l.from_type = a.type and l.from_id = a.id
      ))
  ),
  -- Who each person emailed outside Dextr in the range or the 30 days before:
  -- an incoming email only counts as a reply from one of them.
  emailed as materialized (
    select distinct a.owner_id, x as address
    from public.hubspot_activities a, unnest(public.external_emails(a.details ->> 'to')) x
    where a.type = 'email' and not a.archived and a.direction <> 'INCOMING_EMAIL' and a.owner_id = any (p_owner_ids)
      and a.occurred_at >= p_start - interval '30 days' and a.occurred_at < p_end
  ),
  replies as materialized (
    select distinct h.id
    from hs h
    cross join lateral unnest(h.people) f(address)
    join emailed e on e.owner_id = h.owner_id and e.address = f.address
    where h.type = 'email' and h.direction = 'INCOMING_EMAIL'
      and not public.email_is_automatic(h.title) and not public.email_is_calendar_response(h.title)
  ),
  hs_kept as (
    select * from hs
    where type <> 'email'
      or (direction <> 'INCOMING_EMAIL' and cardinality(people) > 0)
      or (direction = 'INCOMING_EMAIL' and id in (select r.id from replies r))
  ),
  ac as (
    select 'call'::text as type, -c.id as id, c.started_at as at, o.owner_id, null::text as title, upper(c.direction) as direction,
           'COMPLETED'::text as status,
           case when c.answered_at is not null then greatest(c.talk_s, 0)::bigint * 1000 end as duration_ms,
           case when c.answered_at is not null then 'f240bbac-87c9-4f6e-bf70-924b57d47db7' else '73a0d17f-1163-4015-bdd5-ec830791da20' end as disposition,
           null::timestamptz as due_at, null::text as snippet, array[c.raw_digits] as people, m.deal_id
    from public.aircall_calls c
    cross join lateral (select min(x.owner_id) as owner_id from owners x where x.email = lower(c.user_email)) o
    left join public.aircall_call_matches m on m.call_id = c.id
    where c.started_at >= p_start and c.started_at < p_end
      and m.hubspot_call_id is null
      and o.owner_id = any (p_owner_ids)
      and (p_deal_id is null or m.deal_id = p_deal_id)
  ),
  acts as (
    select type, id, at, owner_id, title, direction, status, duration_ms, disposition, due_at, snippet, people, null::bigint as deal_id, 'hubspot' as source from hs_kept
    union all
    select type, id, at, owner_id, title, direction, status, duration_ms, disposition, due_at, snippet, people, deal_id, 'aircall' from ac
  ),
  listed as (
    select * from acts where p_types is null or type = any (p_types)
  ),
  page as (
    select * from listed
    order by at desc, type, id
    limit greatest(1, least(p_limit, 200)) offset greatest(p_offset, 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from listed),
    'counts', coalesce((select jsonb_agg(jsonb_build_object('owner_id', owner_id, 'type', type, 'n', n)) from (select owner_id, type, count(*) as n from acts group by owner_id, type) c), '[]'),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'type', p.type, 'id', p.id, 'at', p.at, 'owner_id', p.owner_id, 'title', p.title, 'direction', p.direction,
        'status', p.status, 'duration_ms', p.duration_ms, 'disposition', p.disposition, 'due_at', p.due_at, 'snippet', p.snippet,
        'people', to_jsonb(p.people), 'source', p.source,
        'deal', case
          when p.source = 'aircall' then (select jsonb_build_object('id', d.id, 'name', d.name) from public.hubspot_deals d where d.id = p.deal_id and not d.archived)
          else public.activity_deal(p.type, p.id)
        end
      ) order by p.at desc, p.type, p.id)
      from page p
    ), '[]')
  )
$$;
revoke all on function public.gtm_activity(bigint[], timestamptz, timestamptz, text[], bigint, int, int) from public, anon;
grant execute on function public.gtm_activity(bigint[], timestamptz, timestamptz, text[], bigint, int, int) to authenticated;

-- LinkedIn (Unipile): counts for the GTM overview, the 15-minute job's trigger,
-- and a check that 20261210000000_linkedin.sql took effect.
-- Each owner's messages sent, people messaged and new connections between two
-- times, plus one row with no owner for the totals (people counted once
-- across reps). A chat whose recipient isn't known yet counts as one person.
create or replace function public.linkedin_stats(p_start timestamptz, p_end timestamptz)
returns table (owner_id bigint, dms int, people int, connections int)
language sql
stable
set search_path = ''
as $$
  with m as (
    select lm.owner_id, coalesce(c.person_id, 'chat:' || lm.chat_id) as person
    from public.linkedin_messages lm
    left join public.linkedin_chats c on c.account_id = lm.account_id and c.chat_id = lm.chat_id
    where lm.sent_at >= p_start and lm.sent_at < p_end
  ),
  per as (select m.owner_id, count(*)::int as dms, count(distinct m.person)::int as people from m group by m.owner_id),
  rel as (
    select r.owner_id, count(*)::int as n from public.linkedin_relations r
    where r.connected_at >= p_start and r.connected_at < p_end group by r.owner_id
  )
  select coalesce(per.owner_id, rel.owner_id), coalesce(per.dms, 0), coalesce(per.people, 0), coalesce(rel.n, 0)
  from per full join rel on rel.owner_id = per.owner_id
  union all
  select null::bigint, (select count(*)::int from m), (select count(distinct m.person)::int from m), (select coalesce(sum(rel.n), 0)::int from rel)
$$;
revoke all on function public.linkedin_stats(timestamptz, timestamptz) from public, anon, authenticated;

-- POST <app_url>/api/sync/linkedin with the shared secret, like the other jobs.
create or replace function public.trigger_linkedin_sync()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  app_url text := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url');
  cron_secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret');
begin
  if app_url is null or cron_secret is null then
    raise exception 'Missing vault secret(s):%. Store them with vault.create_secret (see the top of supabase/migrations/20261016020000_sync_schedule.sql).',
      concat_ws(',', case when app_url is null then ' app_url' end, case when cron_secret is null then ' cron_secret' end);
  end if;
  return net.http_post(
    url := rtrim(app_url, '/') || '/api/sync/linkedin',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || cron_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  );
end;
$$;
revoke all on function public.trigger_linkedin_sync() from public, anon, authenticated;

-- What this file set up, so the server can confirm it took effect.
create or replace function public.linkedin_setup_check()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'tables', (select coalesce(jsonb_agg(c.relname order by c.relname), '[]') from pg_class c join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'public' and c.relkind = 'r' and c.relname in ('unipile_accounts', 'linkedin_messages', 'linkedin_chats', 'linkedin_relations')),
    'rls', (select coalesce(bool_and(c.relrowsecurity), false) from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relname in ('unipile_accounts', 'linkedin_messages', 'linkedin_chats', 'linkedin_relations')),
    'job', (select jsonb_build_object('schedule', j.schedule, 'command', j.command, 'active', j.active) from cron.job j where j.jobname = 'linkedin-sync')
  )
$$;
revoke all on function public.linkedin_setup_check() from public, anon, authenticated;
