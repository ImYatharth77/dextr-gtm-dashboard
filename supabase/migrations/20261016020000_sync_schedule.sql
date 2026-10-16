-- Phase 2: run the HubSpot sync every 15 minutes.
--
-- Vercel's free plan only allows daily cron jobs, so Supabase's scheduler
-- (pg_cron) calls the dashboard's sync endpoint instead, using pg_net.
--
-- BEFORE running this file, store two values in Supabase's vault. Run this
-- once in the SQL editor, with your own values in place of the brackets:
--
--   select vault.create_secret('<CRON_SECRET from .env.local>', 'cron_secret');
--   select vault.create_secret('https://dextr-gtm-dashboard.vercel.app', 'app_url');
--
-- To change one later:
--   select vault.update_secret((select id from vault.secrets where name = 'cron_secret'), '<new value>');
--
-- Then paste this whole file into the SQL editor and run it. Safe to run again.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Calls POST <app_url>/api/sync/hubspot with the shared secret. The endpoint
-- answers straight away and runs the sync in the background.
create or replace function public.trigger_hubspot_sync()
returns bigint
language sql
security definer
set search_path = ''
as $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/sync/hubspot',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  );
$$;

revoke all on function public.trigger_hubspot_sync() from public, anon, authenticated;

-- Every 15 minutes. Scheduling again under the same name replaces the job.
select cron.schedule('hubspot-sync', '*/15 * * * *', 'select public.trigger_hubspot_sync()');

-- Useful checks:
--   select * from cron.job;                                   -- the schedule
--   select * from cron.job_run_details order by start_time desc limit 5;
--   select * from net._http_response order by created desc limit 5;  -- replies from Vercel (expect 202)
--   select public.trigger_hubspot_sync();                     -- run one now
