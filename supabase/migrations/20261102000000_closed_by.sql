-- HubSpot's "Closed by" deal property (a HubSpot user), copied by the sync.
-- The deal owner brought the lead in; Closed by is who closed it. The
-- account page shows it for won sales deals, blank when it isn't set.
--
-- Run this before deploying the code that syncs it. Safe to run again.
alter table public.hubspot_deals add column if not exists closed_by_id bigint;
