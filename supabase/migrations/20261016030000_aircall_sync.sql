-- History: run once, in order, when setting up a new project. Functions defined
-- here are kept up to date in supabase/functions.sql; don't re-run this file to
-- change or repair them.
-- Phase 3: a copy of Aircall calls in Supabase.
-- Paste this whole file into the Supabase SQL editor and run it once.

create table if not exists public.aircall_users (
  id bigint primary key,
  email text,
  name text,
  available boolean,
  synced_at timestamptz not null default now()
);
create index if not exists aircall_users_email_idx on public.aircall_users (lower(email));

create table if not exists public.aircall_calls (
  id bigint primary key,
  direction text,                 -- inbound or outbound
  status text,                    -- initial, answered or done
  started_at timestamptz,
  answered_at timestamptz,        -- null when nobody (or no voicemail) picked up
  ended_at timestamptz,
  duration_s int,                 -- ended - started, ringing included
  talk_s int,                     -- ended - answered; kept for a future voicemail cutoff
  user_id bigint,                 -- the Aircall user who made or took the call
  user_email text,
  user_name text,
  raw_digits text,                -- the other party's number
  line_name text,                 -- the Aircall number used
  missed_call_reason text,
  has_voicemail boolean not null default false,  -- only for inbound calls
  has_recording boolean not null default false,
  tags jsonb not null default '[]'::jsonb,
  comments_count int not null default 0,
  synced_at timestamptz not null default now()
);
create index if not exists aircall_calls_user_time_idx on public.aircall_calls (user_id, started_at);
create index if not exists aircall_calls_email_time_idx on public.aircall_calls (lower(user_email), started_at);
create index if not exists aircall_calls_time_idx on public.aircall_calls (direction, started_at);

-- Logged-in users read; only the sync writes (with the secret key).
do $$
declare
  t text;
begin
  foreach t in array array['aircall_users', 'aircall_calls'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "Logged-in users can read" on public.%I', t);
    execute format('create policy "Logged-in users can read" on public.%I for select to authenticated using (true)', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end;
$$;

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

select cron.schedule('aircall-sync', '2-59/15 * * * *', 'select public.trigger_aircall_sync()');
