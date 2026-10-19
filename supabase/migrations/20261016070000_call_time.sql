-- History: run once, in order, when setting up a new project. Functions defined
-- here are kept up to date in supabase/functions.sql; don't re-run this file to
-- change or repair them.
-- Home: outbound calls, answered calls and talk time per Aircall user in a
-- time range, added up in the database so there's no 1,000-row limit.
-- Paste this whole file into the Supabase SQL editor and run it once.
--
-- Talk time is from when the call was answered to when it ended, so ringing
-- isn't counted. Voicemails left count, because Aircall marks them answered.

create or replace function public.aircall_call_stats(p_start timestamptz, p_end timestamptz)
returns table (user_email text, calls bigint, connected bigint, talk_s bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    lower(c.user_email) as user_email,
    count(*) as calls,
    count(c.answered_at) as connected,
    coalesce(sum(case when c.answered_at is not null then greatest(c.talk_s, 0) end), 0) as talk_s
  from public.aircall_calls c
  where c.direction = 'outbound'
    and c.user_email is not null
    and c.started_at >= p_start
    and c.started_at < p_end
  group by lower(c.user_email);
$$;

revoke all on function public.aircall_call_stats(timestamptz, timestamptz) from public, anon;
grant execute on function public.aircall_call_stats(timestamptz, timestamptz) to authenticated;
