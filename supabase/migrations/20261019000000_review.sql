-- From the October review. Run supabase/functions.sql first (it adds
-- is_member), then this file, once. It is safe to run again.

-- 1. Reading CRM data needs a dashboard profile, not just any login. Every
--    "anyone logged in can read" policy becomes "dashboard members can read".
do $$
declare
  p record;
begin
  for p in
    select tablename, policyname
    from pg_policies
    where schemaname = 'public' and cmd = 'SELECT' and qual = 'true' and 'authenticated' = any (roles)
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_member())', p.policyname, p.tablename);
  end loop;
end;
$$;

-- 2. The browser-error rate limit looks up each person's recent entries.
create index if not exists app_logs_browser_user_idx on public.app_logs (user_email, at desc) where source = 'browser';
