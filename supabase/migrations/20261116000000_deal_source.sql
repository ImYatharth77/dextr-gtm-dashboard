-- HubSpot's Deal Source (Glamping Show, VRMA, DAI: where the deal came
-- from), copied by the sync. The Deals screen filters by it.
--
-- Run this before deploying the code that syncs it. Safe to run again.
alter table public.hubspot_deals add column if not exists deal_source text;
