-- What an account page shows about the customer, copied by the sync from
-- HubSpot: the company's PMS, property type and number of rooms, and the
-- deal's Dextr products and contract length.
--
-- Run this before deploying the code that syncs them. Safe to run again.
alter table public.hubspot_companies add column if not exists pms text;
alter table public.hubspot_companies add column if not exists property_type text;
alter table public.hubspot_companies add column if not exists rooms integer;
alter table public.hubspot_deals add column if not exists dextr_products text;
alter table public.hubspot_deals add column if not exists contract_duration text;
