-- History: run once, in order, when setting up a new project. Functions defined
-- here are kept up to date in supabase/functions.sql; don't re-run this file to
-- change or repair them.
-- Phase 4: settings, the team roster and deal overrides for the forecast.
-- Paste this whole file into the Supabase SQL editor and run it once.
-- It never overwrites values someone has changed.

-- Settings, one JSON document per key. Everyone reads, admins edit.
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.app_settings (key, value) values
  ('forecast', '{
    "stages": {
      "qualified_opp":  {"probability": 0.10},
      "demo_scheduled": {"probability": 0.20},
      "demo_held":      {"probability": 0.40, "typicalDays": 30},
      "negotiations":   {"probability": 0.60, "typicalDays": 12},
      "contract_sent":  {"probability": 0.90, "typicalDays": 10}
    },
    "timing": {
      "on_pace": 1.0,
      "first_week_next_month": 0.5,
      "later_next_month": 0.0,
      "past_pace": 0.5,
      "stalled": 0.25,
      "pushed_inactive": 0.0,
      "early_qualified_opp": 0.10,
      "early_demo_scheduled": 0.25
    },
    "rampTargets": {
      "rep":        [36000, 40000, 44000, 48000, 52000, 55000],
      "enterprise": [180000, 200000, 220000, 240000, 260000, 275000]
    },
    "missingAmountMonthly": 300
  }'::jsonb),
  ('funnel_baselines', '{
    "attempted_to_connected": 0.75,
    "connected_to_qualified": 0.10,
    "qualified_to_demo": 0.40,
    "demo_to_close": 0.33
  }'::jsonb),
  ('rigor', '{
    "touchWarningDays": [3, 7, 10],
    "stuckDays": 7,
    "pastDueDaysAfterDemoHeld": 30
  }'::jsonb)
on conflict (key) do nothing;

-- Everyone who owns deals in HubSpot, with the role that decides their
-- target and which leaderboards they appear on.
create table if not exists public.team_members (
  hubspot_owner_id bigint primary key,
  full_name text not null,
  display_name text not null,
  email text,
  role text not null check (role in ('rep', 'enterprise', 'leadership', 'excluded')),
  -- The calendar month their ramp starts (month 1). Null means no target.
  ramp_start_month date check (ramp_start_month is null or extract(day from ramp_start_month) = 1),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.team_members (hubspot_owner_id, full_name, display_name, email, role, ramp_start_month) values
  (167033751, 'Alex Ramirez',         'Alex Ramirez', null, 'rep',        '2026-09-01'),
  (167992833, 'Raghu Ramdas',         'Raghu',        null, 'rep',        '2026-09-01'),
  (168383063, 'Divya Arora',          'Divya',        null, 'rep',        '2026-10-01'),
  (169021207, 'Mubarak Khan',         'Mubarak',      null, 'rep',        '2026-10-01'),
  (168318346, 'Alex Woolsey',         'Alex Woolsey', null, 'enterprise', '2026-10-01'),
  (166482051, 'Angel Kelchev',        'Angel',        null, 'leadership', null),
  (166889552, 'Sajid Shariff',        'Sajid',        null, 'leadership', null),
  (166608417, 'Yatharth Champaneria', 'Yatharth',     null, 'excluded',   null),
  (95913730,  'Deva Amin',            'Deva',         null, 'excluded',   null),
  (166495393, 'GTM Team',             'GTM Team',     null, 'excluded',   null),
  (97782874,  'Justin Best',          'Justin',       null, 'excluded',   null)
on conflict (hubspot_owner_id) do nothing;

-- Fill in emails from HubSpot owners (used to match Aircall users and logins).
update public.team_members t
set email = o.email
from public.hubspot_owners o
where o.id = t.hubspot_owner_id and t.email is null and o.email is not null;

-- A deal marked Pushed / inactive by hand, and who did it.
create table if not exists public.deal_overrides (
  deal_id bigint primary key references public.hubspot_deals (id) on delete cascade,
  status text not null default 'pushed_inactive' check (status in ('pushed_inactive')),
  set_by uuid references auth.users (id) on delete set null,
  set_by_name text,
  set_at timestamptz not null default now(),
  note text
);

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

-- Row-level security.
alter table public.app_settings enable row level security;
alter table public.team_members enable row level security;
alter table public.deal_overrides enable row level security;
revoke all on public.app_settings, public.team_members, public.deal_overrides from anon;

drop policy if exists "Logged-in users can read" on public.app_settings;
create policy "Logged-in users can read" on public.app_settings for select to authenticated using (true);
drop policy if exists "Admins can change settings" on public.app_settings;
create policy "Admins can change settings" on public.app_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Logged-in users can read" on public.team_members;
create policy "Logged-in users can read" on public.team_members for select to authenticated using (true);
drop policy if exists "Admins can change the team" on public.team_members;
create policy "Admins can change the team" on public.team_members for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Logged-in users can read" on public.deal_overrides;
create policy "Logged-in users can read" on public.deal_overrides for select to authenticated using (true);
drop policy if exists "Owner or admin can set overrides" on public.deal_overrides;
create policy "Owner or admin can set overrides" on public.deal_overrides for insert to authenticated
  with check (public.can_override_deal(deal_id) and set_by = (select auth.uid()));
drop policy if exists "Owner or admin can clear overrides" on public.deal_overrides;
create policy "Owner or admin can clear overrides" on public.deal_overrides for delete to authenticated
  using (public.can_override_deal(deal_id));

grant select, update on public.app_settings to authenticated;
grant select, insert, update, delete on public.team_members to authenticated;
grant select, insert, delete on public.deal_overrides to authenticated;
