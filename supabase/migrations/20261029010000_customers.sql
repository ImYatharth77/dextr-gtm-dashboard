-- Customers: one deal per live customer in HubSpot's CS Pipeline (Active, At
-- risk, Churned). These are the Customer success fields the Customers tab
-- shows, copied by the sync: when the customer went live, and each ask
-- (review, testimonial, upsell) with its status and the date it was asked.
--
-- Run this before deploying the code that syncs them. Safe to run again.
alter table public.hubspot_deals add column if not exists cs_live_since date;
alter table public.hubspot_deals add column if not exists cs_review_status text;
alter table public.hubspot_deals add column if not exists cs_review_asked_on date;
alter table public.hubspot_deals add column if not exists cs_testimonial_status text;
alter table public.hubspot_deals add column if not exists cs_testimonial_asked_on date;
alter table public.hubspot_deals add column if not exists cs_upsell_status text;
alter table public.hubspot_deals add column if not exists cs_upsell_asked_on date;
