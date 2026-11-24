-- The sales plan: each seller's (and channel's) new-ARR target per month,
-- copied from the company's financial model (its Revenue sheet) in
-- Settings → Targets. It replaces the per-role ramp tables: the forecast,
-- zones and Home read each seller's target from here, and the company target
-- is the sum of every line, unhired seats included.
--
-- One row in app_settings, replaced whole on each import. Admins update it
-- (the existing "Admins can change settings" policy); everyone who can read
-- settings can read it.
--
-- Run this before deploying the code that reads it. Safe to run again.
insert into public.app_settings (key, value)
values ('sales_targets', '{"lines": [], "importedAt": null, "importedBy": null}'::jsonb)
on conflict (key) do nothing;
