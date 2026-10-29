-- Which sections of the dashboard each login sees: Sales (Home, Deals,
-- Pipeline), Delivery, and later Customers and Company. Admins see every
-- section whatever is stored here. Run once in the Supabase SQL editor; it is
-- safe to run again.

alter table public.profiles
  add column if not exists sections text[] not null default '{}';

alter table public.profiles drop constraint if exists profiles_sections_check;
alter table public.profiles
  add constraint profiles_sections_check
  check (sections <@ array['sales', 'delivery', 'customers', 'company']::text[]);

comment on column public.profiles.sections is 'Sections this login sees (sales, delivery, customers, company). Admins see all. New logins start with none until an admin picks.';

-- Everyone who already has a login keeps seeing what they see today.
update public.profiles
set sections = array['sales', 'delivery']
where sections = '{}';
