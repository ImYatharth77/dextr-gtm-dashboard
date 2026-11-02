-- Customer Success's quarterly checklist. One list of tasks, edited on the
-- Customer Success page, that every CS deal works through each quarter. A
-- deal's quarters run from the day its CS deal was created (Pacific), three
-- months at a time, and the checklist starts empty each quarter.
--
-- - cs_checklist_tasks: the tasks, in order. Removing one archives it, so
--   quarters it was ticked in keep their record.
-- - cs_checklist_done: a task ticked for a deal in the quarter starting on
--   quarter_start, and who ticked it.
--
-- Logins that see Customer Success (admins see every section) can read and
-- change both. Run this before deploying the code that uses them. Safe to
-- run again.

create table if not exists public.cs_checklist_tasks (
  id bigint generated always as identity primary key,
  label text not null check (length(btrim(label)) between 1 and 200),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  created_by_name text,
  archived_at timestamptz
);

create table if not exists public.cs_checklist_done (
  deal_id bigint not null references public.hubspot_deals (id) on delete cascade,
  task_id bigint not null references public.cs_checklist_tasks (id) on delete cascade,
  quarter_start date not null,
  done_by uuid references auth.users (id) on delete set null,
  done_by_name text,
  done_at timestamptz not null default now(),
  primary key (deal_id, task_id, quarter_start)
);

alter table public.cs_checklist_tasks enable row level security;
alter table public.cs_checklist_done enable row level security;
revoke all on public.cs_checklist_tasks, public.cs_checklist_done from anon;

drop policy if exists "Customer Success can read" on public.cs_checklist_tasks;
create policy "Customer Success can read" on public.cs_checklist_tasks for select to authenticated using (public.has_section('customers'));
drop policy if exists "Customer Success can add" on public.cs_checklist_tasks;
create policy "Customer Success can add" on public.cs_checklist_tasks for insert to authenticated with check (public.has_section('customers'));
drop policy if exists "Customer Success can change" on public.cs_checklist_tasks;
create policy "Customer Success can change" on public.cs_checklist_tasks for update to authenticated
  using (public.has_section('customers')) with check (public.has_section('customers'));

drop policy if exists "Customer Success can read" on public.cs_checklist_done;
create policy "Customer Success can read" on public.cs_checklist_done for select to authenticated using (public.has_section('customers'));
drop policy if exists "Customer Success can tick" on public.cs_checklist_done;
create policy "Customer Success can tick" on public.cs_checklist_done for insert to authenticated
  with check (public.has_section('customers') and done_by = (select auth.uid()));
drop policy if exists "Customer Success can untick" on public.cs_checklist_done;
create policy "Customer Success can untick" on public.cs_checklist_done for delete to authenticated using (public.has_section('customers'));

grant select, insert, update on public.cs_checklist_tasks to authenticated;
grant select, insert, delete on public.cs_checklist_done to authenticated;
