-- Delivery: onboarding deals live in HubSpot's Onboarding Pipeline, one per
-- won sales deal. These are the fields the Delivery tab shows, copied by the
-- sync: who on the delivery team owns it, and the Project Management group
-- (start, target and completed dates, health, latest update, links).
--
-- Run this before deploying the code that syncs them.
alter table public.hubspot_deals add column if not exists delivery_owner_id bigint;
alter table public.hubspot_deals add column if not exists start_date date;
alter table public.hubspot_deals add column if not exists target_date date;
alter table public.hubspot_deals add column if not exists completed_date date;
alter table public.hubspot_deals add column if not exists health text;
alter table public.hubspot_deals add column if not exists latest_update text;
alter table public.hubspot_deals add column if not exists links text;

-- Sales screens read only the Sales Pipeline; Delivery only the Onboarding one.
create index if not exists hubspot_deals_pipeline_idx on public.hubspot_deals (pipeline_id);
