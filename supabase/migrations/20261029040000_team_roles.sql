-- Two more team roles for Settings → Team: the Onboarding team and the
-- Customer Success team. Like 'excluded', they're on no sales leaderboard.

-- Drop the old role check, whatever Postgres named it.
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
  check (role in ('rep', 'enterprise', 'leadership', 'onboarding', 'cs', 'excluded'));
