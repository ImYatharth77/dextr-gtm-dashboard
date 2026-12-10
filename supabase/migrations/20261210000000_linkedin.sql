-- LinkedIn outreach from Unipile, for the GTM overview's LinkedIn table.
-- Only metadata is kept, never a message's text: who sent it (account and
-- HubSpot owner), which chat, when, and who it went to (LinkedIn id, name,
-- profile link). Unipile's webhook (/api/webhooks/unipile) saves new
-- messages, new connections and new accounts; a backstop job every 15
-- minutes (/api/sync/linkedin, at :11, :26, :41, :56) fills any gap.
--
-- Only the server reads and writes these tables, with the secret key, so row
-- level security is on with no policies.
--
-- Run this whole file once in the Supabase SQL editor. Safe to run again.
-- Then check it took: select public.linkedin_setup_check();

begin;

-- Each connected LinkedIn account and the HubSpot owner it belongs to
-- (set in Settings → LinkedIn, or by the rep's own connect link).
create table if not exists public.unipile_accounts (
  account_id text primary key,
  owner_id bigint,
  name text,
  status text,
  provider_user_id text,
  connected_at timestamptz,
  updated_at timestamptz not null default now()
);

-- Messages the rep sent. The Unipile message id makes a repeated webhook a no-op.
create table if not exists public.linkedin_messages (
  id text primary key,
  account_id text not null,
  owner_id bigint not null,
  chat_id text not null,
  direction text not null default 'outbound' check (direction = 'outbound'),
  sent_at timestamptz not null,
  saved_at timestamptz not null default now()
);
create index if not exists linkedin_messages_owner_time_idx on public.linkedin_messages (owner_id, sent_at);
create index if not exists linkedin_messages_time_idx on public.linkedin_messages (sent_at);

-- Who each 1:1 chat is with, for "people messaged".
create table if not exists public.linkedin_chats (
  account_id text not null,
  chat_id text not null,
  person_id text,
  person_name text,
  person_url text,
  updated_at timestamptz not null default now(),
  primary key (account_id, chat_id)
);

-- New connections (Unipile's relation.new).
create table if not exists public.linkedin_relations (
  account_id text not null,
  person_id text not null,
  owner_id bigint not null,
  person_name text,
  person_url text,
  connected_at timestamptz not null,
  primary key (account_id, person_id)
);
create index if not exists linkedin_relations_owner_time_idx on public.linkedin_relations (owner_id, connected_at);

alter table public.unipile_accounts enable row level security;
alter table public.linkedin_messages enable row level security;
alter table public.linkedin_chats enable row level security;
alter table public.linkedin_relations enable row level security;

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

-- At :11, :26, :41, :56: after HubSpot (:00), Aircall (:02), suggestions (:06) and coaching (:09).
select cron.schedule('linkedin-sync', '11-59/15 * * * *', 'select public.trigger_linkedin_sync()');

commit;
