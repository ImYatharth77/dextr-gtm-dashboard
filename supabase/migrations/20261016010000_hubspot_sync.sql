-- History: run once, in order, when setting up a new project. Functions defined
-- here are kept up to date in supabase/functions.sql; don't re-run this file to
-- change or repair them.
-- Phase 2: a copy of HubSpot in Supabase, refreshed every 15 minutes.
-- Paste this whole file into the Supabase SQL editor and run it once.
--
-- Only the sync (server code with the secret key) writes these tables.
-- Everyone logged in can read them, because the whole team sees everything.

-- Owners: the people deals and activities are assigned to.
create table if not exists public.hubspot_owners (
  id bigint primary key,
  email text,
  first_name text,
  last_name text,
  user_id bigint,
  active boolean not null default true,
  synced_at timestamptz not null default now()
);

-- Deal pipeline stages, with HubSpot's own labels and order.
create table if not exists public.hubspot_stages (
  id text primary key,
  pipeline_id text not null,
  label text not null,
  display_order int not null,
  hubspot_probability numeric,
  is_closed boolean not null default false,
  synced_at timestamptz not null default now()
);

create table if not exists public.hubspot_deals (
  id bigint primary key,
  name text,
  pipeline_id text,
  stage_id text,
  amount numeric,              -- monthly fee, as entered in HubSpot
  currency text,
  owner_id bigint,
  created_at timestamptz,
  close_date timestamptz,
  next_step text,
  next_step_date date,         -- a calendar date with no time
  next_activity_at timestamptz,
  next_meeting_at timestamptz,
  last_contacted_at timestamptz,
  closed_lost_reason text,
  hs_modified_at timestamptz,
  archived boolean not null default false,
  synced_at timestamptz not null default now()
);
create index if not exists hubspot_deals_owner_idx on public.hubspot_deals (owner_id);
create index if not exists hubspot_deals_stage_idx on public.hubspot_deals (stage_id);

-- Every time a deal entered a stage, oldest first. Rebuilt for a deal each
-- time that deal changes. Used for "entered Demo Held this month" and the
-- stage changes on the account timeline.
create table if not exists public.hubspot_deal_stage_history (
  deal_id bigint not null references public.hubspot_deals (id) on delete cascade,
  stage_id text not null,
  entered_at timestamptz not null,
  source_type text,
  updated_by_user_id bigint,
  primary key (deal_id, entered_at, stage_id)
);

create table if not exists public.hubspot_companies (
  id bigint primary key,
  name text,
  domain text,
  city text,
  state text,
  phone text,
  owner_id bigint,
  hs_modified_at timestamptz,
  archived boolean not null default false,
  synced_at timestamptz not null default now()
);
create index if not exists hubspot_companies_domain_idx on public.hubspot_companies (lower(domain));

create table if not exists public.hubspot_contacts (
  id bigint primary key,
  first_name text,
  last_name text,
  email text,
  job_title text,
  phone text,
  company_name text,
  owner_id bigint,
  hs_modified_at timestamptz,
  archived boolean not null default false,
  synced_at timestamptz not null default now()
);

-- Calls, emails, meetings, notes and tasks in one table.
create table if not exists public.hubspot_activities (
  type text not null check (type in ('call', 'email', 'meeting', 'note', 'task')),
  id bigint not null,
  occurred_at timestamptz,     -- when it happened (a task's due date)
  owner_id bigint,
  title text,
  body text,
  direction text,
  status text,
  duration_ms bigint,
  details jsonb not null default '{}'::jsonb,
  hs_created_at timestamptz,
  hs_modified_at timestamptz,
  archived boolean not null default false,
  synced_at timestamptz not null default now(),
  primary key (type, id)
);
create index if not exists hubspot_activities_owner_time_idx on public.hubspot_activities (owner_id, occurred_at);
create index if not exists hubspot_activities_time_idx on public.hubspot_activities (type, occurred_at);

-- Links between records: deal to company and contacts, contact to company,
-- and each activity to the deals, contacts and companies it is logged on.
create table if not exists public.hubspot_associations (
  from_type text not null,
  from_id bigint not null,
  to_type text not null,
  to_id bigint not null,
  primary key (from_type, from_id, to_type, to_id)
);
create index if not exists hubspot_associations_to_idx on public.hubspot_associations (to_type, to_id);

-- Where each object type's incremental sync got to.
create table if not exists public.sync_state (
  source text not null,
  object text not null,
  cursor_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (source, object)
);

-- One row per sync attempt: cron, the Refresh button, or a manual run.
create table if not exists public.sync_runs (
  id bigserial primary key,
  source text not null,
  trigger text not null check (trigger in ('cron', 'manual', 'refresh')),
  triggered_by uuid references auth.users (id) on delete set null,
  status text not null default 'running' check (status in ('running', 'success', 'partial', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  counts jsonb not null default '{}'::jsonb,
  error text
);
create index if not exists sync_runs_source_started_idx on public.sync_runs (source, started_at desc);
-- At most one running sync per source.
create unique index if not exists sync_runs_one_running_idx on public.sync_runs (source) where status = 'running';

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

-- Row-level security: logged-in users read, nobody writes through the API.
do $$
declare
  t text;
begin
  foreach t in array array[
    'hubspot_owners', 'hubspot_stages', 'hubspot_deals', 'hubspot_deal_stage_history',
    'hubspot_companies', 'hubspot_contacts', 'hubspot_activities', 'hubspot_associations', 'sync_runs'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "Logged-in users can read" on public.%I', t);
    execute format('create policy "Logged-in users can read" on public.%I for select to authenticated using (true)', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end;
$$;

-- Sync bookkeeping is server-only.
alter table public.sync_state enable row level security;
revoke all on public.sync_state from anon, authenticated;
revoke all on sequence public.sync_runs_id_seq from anon, authenticated;
