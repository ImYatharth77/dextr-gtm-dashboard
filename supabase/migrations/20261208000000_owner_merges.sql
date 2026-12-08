-- One person, two HubSpot owners. Alex Woolsey has an old owner
-- (alexwoolsey@dextr.ai, 168318346) and a new one (alex@dextr.ai, 104692773).
-- Her deals, meetings and tasks moved to the new owner in HubSpot, but emails
-- from her old mailbox are still logged under the old one. The dashboard files
-- both under the new owner; HubSpot itself is not changed.
--
-- The owner_merges setting (app_settings) says which old owner belongs to
-- which. The sync swaps the old id for the new one on every row it saves and
-- marks the old owner inactive (lib/sync/owner-merges.ts). Step 2 moves the
-- rows already copied.
--
-- On the live project this was applied on 2026-12-08 through the API with the
-- secret key (the same writes as below). Safe to run again.
-- To merge someone else later: add an entry to the setting, run step 2 again,
-- and move their Settings → Team row and target line as in step 3.

begin;

-- 1. The setting.
insert into public.app_settings (key, value)
values ('owner_merges', '{"merges": [{"from_owner_id": 168318346, "to_owner_id": 104692773, "note": "Alex Woolsey: alexwoolsey@dextr.ai is now alex@dextr.ai"}]}'::jsonb)
on conflict (key) do update set value = excluded.value, updated_at = now();

-- 2. Rows already copied from HubSpot move to the new owner.
create temporary table merges on commit drop as
select (m ->> 'from_owner_id')::bigint as from_owner_id, (m ->> 'to_owner_id')::bigint as to_owner_id
from public.app_settings s, jsonb_array_elements(s.value -> 'merges') m
where s.key = 'owner_merges';

update public.hubspot_deals d set owner_id = m.to_owner_id from merges m where d.owner_id = m.from_owner_id;
update public.hubspot_deals d set delivery_owner_id = m.to_owner_id from merges m where d.delivery_owner_id = m.from_owner_id;
update public.hubspot_deals d set closed_by_id = m.to_owner_id from merges m where d.closed_by_id = m.from_owner_id;
update public.hubspot_activities a set owner_id = m.to_owner_id from merges m where a.owner_id = m.from_owner_id;
update public.hubspot_contacts c set owner_id = m.to_owner_id from merges m where c.owner_id = m.from_owner_id;
update public.hubspot_companies c set owner_id = m.to_owner_id from merges m where c.owner_id = m.from_owner_id;
update public.hubspot_tickets t set owner_id = m.to_owner_id from merges m where t.owner_id = m.from_owner_id;
-- Nobody can pick the old owner any more (the sync keeps it this way).
update public.hubspot_owners o set active = false from merges m where o.id = m.from_owner_id;

-- 3. Alex's Settings → Team row moves to the new owner with her new email,
--    keeping her role, ramp start and email check. The old row is marked
--    removed, so it's hidden from the team and plan imports can't match it.
insert into public.team_members (hubspot_owner_id, full_name, display_name, email, role, ramp_start_month, email_check, updated_by, updated_at)
select 104692773, t.full_name, t.display_name, 'alex@dextr.ai', t.role, t.ramp_start_month, t.email_check, null, now()
from public.team_members t
where t.hubspot_owner_id = 168318346 and t.role <> 'removed'
on conflict (hubspot_owner_id) do update set
  full_name = excluded.full_name,
  display_name = excluded.display_name,
  email = excluded.email,
  role = excluded.role,
  ramp_start_month = excluded.ramp_start_month,
  email_check = excluded.email_check,
  updated_at = excluded.updated_at;
update public.team_members set role = 'removed', updated_at = now() where hubspot_owner_id = 168318346;

--    Her line in the sales plan (Settings → Targets) follows: every plan
--    line's sellers are moved through the merges, without duplicates.
update public.app_settings s
set value = jsonb_set(s.value, '{lines}', (
  select coalesce(jsonb_agg(
    case when x.line ? 'ownerIds' then jsonb_set(x.line, '{ownerIds}', (
      select coalesce(jsonb_agg(y.id order by y.pos), '[]'::jsonb)
      from (
        select coalesce(m.to_owner_id, o.value::bigint) as id, min(o.ord) as pos
        from jsonb_array_elements_text(x.line -> 'ownerIds') with ordinality o(value, ord)
        left join merges m on m.from_owner_id = o.value::bigint
        group by 1
      ) y
    )) else x.line end
    order by x.ord), '[]'::jsonb)
  from jsonb_array_elements(s.value -> 'lines') with ordinality x(line, ord)
))
where s.key = 'sales_targets' and jsonb_typeof(s.value -> 'lines') = 'array';

commit;
