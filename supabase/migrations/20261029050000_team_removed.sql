-- Settings → Team can remove someone: role 'removed' hides them from the
-- team list and every leaderboard. Their deals still count in the company
-- total, and Restore brings them back as "Not on dashboard".

do $$
declare c text;
begin
  for c in
    select con.conname from pg_constraint con
    where con.conrelid = 'public.team_members'::regclass and con.contype = 'c' and pg_get_constraintdef(con.oid) ilike '%role%'
  loop
    execute format('alter table public.team_members drop constraint %I', c);
  end loop;
end $$;

alter table public.team_members add constraint team_members_role_check
  check (role in ('rep', 'enterprise', 'leadership', 'onboarding', 'cs', 'excluded', 'removed'));
