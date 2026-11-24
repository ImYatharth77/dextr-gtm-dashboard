-- Customer issues as HubSpot tickets, copied by the sync. A ticket lives on
-- the customer's CS deal in HubSpot (the Tickets card on the deal), in
-- HubSpot's built-in Support Pipeline. The Customer Success pages list them,
-- and changing a ticket's status there writes it back to HubSpot.
--
-- Run this before deploying the code that syncs them. Safe to run again.

create table if not exists public.hubspot_tickets (
  id bigint primary key,
  subject text,
  content text,
  pipeline_id text,
  stage_id text,
  priority text,
  owner_id bigint,
  created_at timestamptz,
  closed_at timestamptz,
  hs_modified_at timestamptz,
  archived boolean not null default false,
  synced_at timestamptz not null default now()
);

-- The ticket pipelines' statuses (New, Waiting on contact, Waiting on us, Closed).
create table if not exists public.hubspot_ticket_stages (
  id text primary key,
  pipeline_id text not null,
  label text not null,
  display_order int not null,
  is_closed boolean not null default false,
  synced_at timestamptz not null default now()
);

-- Read like the other HubSpot tables: logins that see any section. Only the
-- sync and the server write.
do $$
declare
  t text;
  p record;
begin
  foreach t in array array['hubspot_tickets', 'hubspot_ticket_stages'] loop
    execute format('alter table public.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t and cmd = 'SELECT' loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('create policy "Logins with a section can read" on public.%I for select to authenticated using (public.has_any_section())', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end;
$$;
