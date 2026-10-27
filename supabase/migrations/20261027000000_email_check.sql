-- Whether Home's "Emails sent to prospects" data check covers this person.
-- On for everyone, as before; turned off for someone (in Settings → Team)
-- who owns deals but doesn't log their email in HubSpot.
--
-- Run this, then supabase/functions.sql (save_settings now saves it).
alter table public.team_members add column if not exists email_check boolean not null default true;
