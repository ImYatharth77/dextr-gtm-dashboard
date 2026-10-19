-- History: run once, in order, when setting up a new project. Functions
-- defined here are kept up to date in supabase/functions.sql; don't re-run
-- this file to change or repair them.
--
-- The chat panel's history. Each person's chats are private to them: no one
-- else, admins included, can read them. Kept for 90 days after the last
-- message. Run after supabase/functions.sql (it uses is_member).

create table if not exists public.chat_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists chat_conversations_user_idx on public.chat_conversations (user_id, updated_at desc);

create table if not exists public.chat_messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references public.chat_conversations (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) between 1 and 20000),
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_conversation_idx on public.chat_messages (conversation_id, id);
create index if not exists chat_messages_created_idx on public.chat_messages (created_at);

alter table public.chat_conversations enable row level security;
alter table public.chat_messages enable row level security;

-- Your own chats only, and only while you have a dashboard profile.
drop policy if exists "Own chats" on public.chat_conversations;
create policy "Own chats" on public.chat_conversations
  for all to authenticated
  using (user_id = (select auth.uid()) and public.is_member())
  with check (user_id = (select auth.uid()) and public.is_member());

drop policy if exists "Messages in own chats" on public.chat_messages;
create policy "Messages in own chats" on public.chat_messages
  for all to authenticated
  using (exists (select 1 from public.chat_conversations c where c.id = conversation_id and c.user_id = (select auth.uid())) and public.is_member())
  with check (exists (select 1 from public.chat_conversations c where c.id = conversation_id and c.user_id = (select auth.uid())) and public.is_member());

revoke all on public.chat_conversations, public.chat_messages from anon;
grant select, insert, update, delete on public.chat_conversations, public.chat_messages to authenticated;

-- Keep 90 days of chats, counted from the last message.
select cron.unschedule('chat-cleanup') where exists (select 1 from cron.job where jobname = 'chat-cleanup');
select cron.schedule('chat-cleanup', '27 11 * * *', $$delete from public.chat_conversations where updated_at < now() - interval '90 days'$$);
