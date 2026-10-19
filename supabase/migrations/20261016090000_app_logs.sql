-- History: run once, in order, when setting up a new project. Functions defined
-- here are kept up to date in supabase/functions.sql; don't re-run this file to
-- change or repair them.
-- Debug logs: errors and warnings from the app, its syncs and people's
-- browsers, for the Logs page. Only the people in can_view_logs() can read
-- them. Paste this whole file into the Supabase SQL editor and run it once.

create table if not exists public.app_logs (
  id bigserial primary key,
  at timestamptz not null default now(),
  level text not null check (level in ('error', 'warn', 'info')),
  source text not null,          -- server, browser, sync:hubspot, sync:aircall
  message text not null,
  path text,                     -- the page or route, when known
  digest text,                   -- Next.js error reference shown on error screens
  user_email text,               -- who saw it, when known
  detail jsonb not null default '{}'::jsonb
);
create index if not exists app_logs_at_idx on public.app_logs (at desc);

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

alter table public.app_logs enable row level security;
drop policy if exists "Log viewers can read" on public.app_logs;
create policy "Log viewers can read" on public.app_logs for select to authenticated using (public.can_view_logs());
revoke all on public.app_logs from anon;
revoke insert, update, delete, truncate on public.app_logs from authenticated;
grant select on public.app_logs to authenticated;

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

-- Keep 30 days of logs.
select cron.unschedule('app-logs-cleanup') where exists (select 1 from cron.job where jobname = 'app-logs-cleanup');
select cron.schedule('app-logs-cleanup', '17 11 * * *', $$delete from public.app_logs where at < now() - interval '30 days'$$);
