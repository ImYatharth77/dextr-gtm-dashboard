-- HubSpot's Deal segment (SMB or Enterprise), copied by the sync. Customer
-- Success splits its customers by it; a CS deal with no segment is in neither.
--
-- Run this before deploying the code that syncs it. Safe to run again.
-- After it runs, reset the deals sync point so the next sync re-reads every
-- deal and fills the column in:
--   delete from public.sync_state where source = 'hubspot' and object = 'deal';
alter table public.hubspot_deals add column if not exists deal_segment text;
