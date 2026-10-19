-- History: run once, in order, when setting up a new project. Functions defined
-- here are kept up to date in supabase/functions.sql; don't re-run this file to
-- change or repair them.
-- Phase 1: one profile per login, with a role.
-- Paste this whole file into the Supabase SQL editor and run it once.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  full_name text,
  display_name text,
  role text not null default 'member' check (role in ('admin', 'member')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profiles is 'One row per dashboard login. Role decides who can change settings and invite people.';

-- The three admins. Anyone else who gets an account starts as a member.
create or replace function public.bootstrap_admin_emails()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['yatharth@dextr.ai', 'angel@dextr.ai', 'sajid@dextr.ai']
$$;

-- Creates the profile row whenever a login is created (invite or dashboard).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, role)
  values (
    new.id,
    lower(new.email),
    case when lower(new.email) = any (public.bootstrap_admin_emails()) then 'admin' else 'member' end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keeps the profile email in step if someone's login email changes.
create or replace function public.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
  set email = lower(new.email), updated_at = now()
  where id = new.id;
  return new;
end;
$$;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute function public.handle_user_email_change();

-- Backfill: logins created before this file was run (for example, the first
-- admin added by hand in the Supabase dashboard).
insert into public.profiles (id, email, role)
select
  u.id,
  lower(u.email),
  case when lower(u.email) = any (public.bootstrap_admin_emails()) then 'admin' else 'member' end
from auth.users u
where u.email is not null
on conflict (id) do nothing;

-- Used by later row-level security policies (settings, deal overrides).
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  )
$$;

revoke all on function public.bootstrap_admin_emails() from public, anon, authenticated;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.handle_user_email_change() from public, anon, authenticated;

-- Row-level security: everyone logged in can read every profile (the whole
-- team sees everything). Nobody can write through the public API. Roles and
-- names are changed only by server code using the secret key, after it has
-- checked the caller is an admin.
alter table public.profiles enable row level security;

drop policy if exists "Logged-in users can read all profiles" on public.profiles;
create policy "Logged-in users can read all profiles"
  on public.profiles
  for select
  to authenticated
  using (true);

revoke all on public.profiles from anon;
revoke insert, update, delete on public.profiles from authenticated;
grant select on public.profiles to authenticated;
