-- History: run once, in order, when setting up a new project. Functions defined
-- here are kept up to date in supabase/functions.sql; don't re-run this file to
-- change or repair them.
-- Call coaching: once a day, each rep's answered outbound calls of a minute or
-- more are read from Aircall's transcripts and sent to Claude in one batch,
-- and the feedback lands here for the Coaching tab (GTM).
-- Run supabase/functions.sql first (it has is_admin and has_section).

-- One row per Pacific day: preparing (reading transcripts), submitted (the
-- batch is with Claude), done or failed.
create table if not exists public.coaching_runs (
  day date primary key,
  status text not null check (status in ('preparing', 'submitted', 'done', 'failed')),
  batch_id text,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  finished_at timestamptz,
  error text,
  counts jsonb not null default '{}'::jsonb   -- reps, calls, transcripts missing, tokens used
);

-- One row per rep per day. The rep is the Aircall user's email, which is also
-- their dashboard login's email.
create table if not exists public.coaching_feedback (
  day date not null,
  rep_email text not null,
  rep_name text,
  calls jsonb not null default '[]'::jsonb,     -- the calls reviewed: ref, Aircall id, time, talk time, talk share, deal
  feedback jsonb,                               -- Claude's feedback (lib/coaching/prompt.ts has its shape)
  error text,                                   -- set instead of feedback when Claude couldn't answer
  model text,
  usage jsonb,
  created_at timestamptz not null default now(),
  primary key (day, rep_email)
);
create index if not exists coaching_feedback_rep_idx on public.coaching_feedback (rep_email, day desc);

-- A rep reads their own feedback (by login email); admins read everyone's.
-- Both need the GTM section. Only the job writes, with the secret key.
alter table public.coaching_feedback enable row level security;
drop policy if exists "Reps read their own, admins all" on public.coaching_feedback;
create policy "Reps read their own, admins all" on public.coaching_feedback for select to authenticated
  using (
    public.has_section('sales')
    and (public.is_admin() or rep_email = (select lower(email) from public.profiles where id = (select auth.uid())))
  );
revoke all on public.coaching_feedback from anon;
revoke insert, update, delete, truncate on public.coaching_feedback from authenticated;
grant select on public.coaching_feedback to authenticated;

alter table public.coaching_runs enable row level security;
drop policy if exists "Admins can read" on public.coaching_runs;
create policy "Admins can read" on public.coaching_runs for select to authenticated using (public.is_admin());
revoke all on public.coaching_runs from anon;
revoke insert, update, delete, truncate on public.coaching_runs from authenticated;
grant select on public.coaching_runs to authenticated;

-- Every 15 minutes the app checks whether today's feedback is due (weekdays
-- from 6 PM Pacific) and collects finished batches. Most runs do nothing.
-- Uses the vault values from 20261016020000_sync_schedule.sql.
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

select cron.schedule('coaching-run', '9-59/15 * * * *', 'select public.trigger_coaching_run()');
-- Feedback is kept for a year.
select cron.schedule('coaching-cleanup', '37 11 * * *', $$delete from public.coaching_feedback where day < (now() at time zone 'America/Los_Angeles')::date - 365; delete from public.coaching_runs where day < (now() at time zone 'America/Los_Angeles')::date - 365$$);
