-- History: run once, in order. Functions defined here are kept up to date in
-- supabase/functions.sql; don't re-run this file to change or repair them.
-- Suggested tickets: every 15 minutes, a few minutes after the HubSpot sync,
-- the app reads new emails from customers in the CS Pipeline and asks Claude
-- whether each one raises something to act on. Those that do are suggested
-- here as a draft ticket; someone in Customer Success creates it in HubSpot
-- or dismisses it. Nothing reaches HubSpot without that click.
-- Run supabase/functions.sql first (it has has_section).

-- One row per customer email the job (or a person making a ticket from an
-- email) has handled, so no email is checked twice or turned into two tickets.
create table if not exists public.ticket_suggestions (
  id bigint generated always as identity primary key,
  email_id bigint not null unique,           -- the HubSpot email (hubspot_activities, type 'email')
  deal_id bigint,                            -- the customer's CS deal; null only when unmatched
  thread_key text not null,                  -- the subject without Re:/Fwd:, to spot later emails in the thread
  -- checking: Claude is reading it. pending: suggested, waiting for a decision.
  -- creating: a ticket is being created from it. created / dismissed: decided.
  -- not_ticket: nothing to act on. follow_up: a later email in a thread that
  -- has an open suggestion. failed: Claude couldn't answer (retried).
  -- unmatched: it reaches more than one customer, so none is guessed.
  status text not null check (status in ('checking', 'pending', 'creating', 'created', 'dismissed', 'not_ticket', 'follow_up', 'failed', 'unmatched')),
  parent_id bigint references public.ticket_suggestions (id) on delete set null,
  email_from text,
  email_subject text,
  email_at timestamptz,
  email_text text,                           -- what the email says, without the messages it quotes
  subject text,                              -- Claude's draft ticket
  description text,
  priority text check (priority in ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
  reason text,                               -- why Claude thinks it's a ticket (or not)
  attempts int not null default 0,
  error text,
  ticket_id bigint,                          -- the HubSpot ticket, once created
  created_at timestamptz not null default now(),
  checked_at timestamptz,                    -- when Claude was asked (the latest attempt)
  claimed_at timestamptz,                    -- when someone started creating a ticket from it
  decided_at timestamptz,
  decided_by uuid references auth.users (id) on delete set null,
  decided_by_name text,
  check (deal_id is not null or status = 'unmatched')
);
create index if not exists ticket_suggestions_open_idx on public.ticket_suggestions (status, deal_id);
create index if not exists ticket_suggestions_thread_idx on public.ticket_suggestions (deal_id, thread_key, email_at);
create index if not exists ticket_suggestions_created_idx on public.ticket_suggestions (created_at);
create index if not exists ticket_suggestions_follow_up_idx on public.ticket_suggestions (parent_id) where status = 'follow_up';

-- Customer Success reads them. Only the server writes: the job, and the
-- create and dismiss actions, which check the person's section first.
alter table public.ticket_suggestions enable row level security;
drop policy if exists "Customer Success can read" on public.ticket_suggestions;
create policy "Customer Success can read" on public.ticket_suggestions for select to authenticated using (public.has_section('customers'));
revoke all on public.ticket_suggestions from anon;
revoke insert, update, delete, truncate on public.ticket_suggestions from authenticated;
grant select on public.ticket_suggestions to authenticated;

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

-- Every 15 minutes, six minutes after the HubSpot sync starts, so new emails are in.
-- Uses the vault values from 20261016020000_sync_schedule.sql.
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

select cron.schedule('ticket-suggestions', '6-59/15 * * * *', 'select public.trigger_ticket_suggestions()');
-- Checked emails are only looked at for a week, so after 90 days the rows that
-- led nowhere go, and created tickets keep their row without the email's text.
select cron.schedule('ticket-suggestions-cleanup', '47 11 * * *', $$delete from public.ticket_suggestions where status in ('not_ticket', 'follow_up', 'dismissed', 'failed', 'unmatched') and created_at < now() - interval '90 days'; update public.ticket_suggestions set email_text = null where status = 'created' and email_text is not null and created_at < now() - interval '90 days'$$);
