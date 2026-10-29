-- Reading data by section, in the database as well as in the app. Until now
-- any dashboard login could read every table straight from Supabase.
--
-- - HubSpot and Aircall data: logins that see any section. Every section
--   shows deal history (Delivery and Customers include the sales deal's), so
--   these can't be split by section without breaking those pages.
-- - The team table too: timelines read it to name who made each Aircall call.
-- - Forecast and Settings rules, Pushed / inactive overrides and reconnects:
--   Sales only.
-- - Profiles, chats and logs keep their own rules.
--
-- Run supabase/functions.sql first (it adds has_section and
-- has_any_section), then this file. It is safe to run again.

do $$
begin
  if to_regprocedure('public.has_section(text)') is null or to_regprocedure('public.has_any_section()') is null then
    raise exception 'Run supabase/functions.sql first: it adds has_section and has_any_section.';
  end if;
end;
$$;

do $$
declare
  t text;
  p record;
begin
  foreach t in array array[
    'hubspot_owners', 'hubspot_stages', 'hubspot_deals', 'hubspot_deal_stage_history',
    'hubspot_companies', 'hubspot_contacts', 'hubspot_activities', 'hubspot_associations',
    'sync_runs', 'aircall_users', 'aircall_calls', 'aircall_call_matches', 'team_members'
  ] loop
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t and cmd = 'SELECT' loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('create policy "Logins with a section can read" on public.%I for select to authenticated using (public.has_any_section())', t);
  end loop;

  foreach t in array array['app_settings', 'deal_overrides', 'deal_reconnects'] loop
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t and cmd = 'SELECT' loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('create policy "Sales can read" on public.%I for select to authenticated using (public.has_section(''sales''))', t);
  end loop;
end;
$$;
