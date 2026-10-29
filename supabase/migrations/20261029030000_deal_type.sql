-- HubSpot's Deal type (New business, Existing business), copied by the sync.
-- An upsell to a live customer is a separate sales deal marked Existing
-- business: Company home counts it as expansion MRR, and the sales forecast
-- and targets leave it out.
--
-- Run this before deploying the code that syncs it. Safe to run again.
alter table public.hubspot_deals add column if not exists deal_type text;
