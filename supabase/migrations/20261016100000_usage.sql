-- History: run once, in order, when setting up a new project. Functions defined
-- here are kept up to date in supabase/functions.sql; don't re-run this file to
-- change or repair them.
-- Usage meter for the Logs page: how full the database is against the Free
-- Plan's 500 MB limit, and how fast it grows. Only log viewers can read it.
-- Paste this whole file into the Supabase SQL editor and run it once.
-- Needs 20261016090000_app_logs.sql first.

-- One row a day with the database's size, so growth is measured, not guessed.
create table if not exists public.usage_snapshots (
  day date primary key,
  db_bytes bigint not null,
  taken_at timestamptz not null default now()
);
alter table public.usage_snapshots enable row level security;
drop policy if exists "Log viewers can read" on public.usage_snapshots;
create policy "Log viewers can read" on public.usage_snapshots for select to authenticated using (public.can_view_logs());
revoke all on public.usage_snapshots from anon;
revoke insert, update, delete, truncate on public.usage_snapshots from authenticated;
grant select on public.usage_snapshots to authenticated;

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

-- A snapshot every day, and one now.
select cron.unschedule('usage-snapshot') where exists (select 1 from cron.job where jobname = 'usage-snapshot');
select cron.schedule('usage-snapshot', '7 8 * * *', 'select public.take_usage_snapshot()');
select public.take_usage_snapshot();
