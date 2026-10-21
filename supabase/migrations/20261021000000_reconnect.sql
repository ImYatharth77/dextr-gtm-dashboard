-- History: run once, in order, when setting up a new project. Functions
-- defined here are kept up to date in supabase/functions.sql; don't re-run
-- this file to change or repair them.
--
-- Reconnecting with lost deals. A Closed Lost deal can have "Resurface after
-- (days)" set in HubSpot; once that time has passed it shows on the Activity
-- screen for 7 days, until someone marks it reconnected. Run after
-- supabase/functions.sql (it uses is_member, can_override_deal and
-- set_reconnect_name).

-- 1. The HubSpot property, copied by the sync.
alter table public.hubspot_deals add column if not exists resurface_after_days int;

-- 2. Who marked a lost deal reconnected, and when. One mark per loss: if the
--    deal is reopened and lost again later, it can resurface again.
create table if not exists public.deal_reconnects (
  deal_id bigint not null,
  lost_at timestamptz not null,
  reconnected_by uuid default auth.uid() references auth.users (id) on delete set null,
  reconnected_by_name text,
  reconnected_at timestamptz not null default now(),
  primary key (deal_id, lost_at)
);

alter table public.deal_reconnects enable row level security;

drop policy if exists "Members read reconnects" on public.deal_reconnects;
create policy "Members read reconnects" on public.deal_reconnects
  for select to authenticated using (public.is_member());

-- The deal's owner or an admin marks it, as with Pushed / inactive.
drop policy if exists "Owner or admin marks reconnected" on public.deal_reconnects;
create policy "Owner or admin marks reconnected" on public.deal_reconnects
  for insert to authenticated
  with check (public.is_member() and public.can_override_deal(deal_id) and reconnected_by = (select auth.uid()));

revoke all on public.deal_reconnects from anon;
grant select, insert on public.deal_reconnects to authenticated;

-- "Reconnected by" always comes from the person's profile, never the browser.
drop trigger if exists deal_reconnects_set_name on public.deal_reconnects;
create trigger deal_reconnects_set_name
  before insert on public.deal_reconnects
  for each row execute function public.set_reconnect_name();
