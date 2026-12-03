# 5. Migration plan

What any replacement for Supabase (and Vercel) has to cover, the decisions to make first, a
suggested order of work, and how to prove nothing was lost. The details behind each line are
in [02-database.md](02-database.md), [03-application.md](03-application.md) and
[04-integrations-and-hosting.md](04-integrations-and-hosting.md).

## Contents

- [What the replacement must provide](#what-the-replacement-must-provide)
- [Decisions to make first](#decisions-to-make-first)
- [Suggested order of work](#suggested-order-of-work)
- [Moving the data](#moving-the-data)
- [Cutover](#cutover)
- [Checking nothing was lost](#checking-nothing-was-lost)
- [Things to fix on the way](#things-to-fix-on-the-way)

## What the replacement must provide

| # | Capability | Today | Why it matters |
|---|---|---|---|
| 1 | A relational database with transactions, JSON columns, partial unique indexes, `ON CONFLICT` upserts, `DISTINCT ON`, CTEs and PL/pgSQL-style functions | Supabase Postgres | 45 SQL functions and the sync's locking and claim patterns depend on these. Anything other than Postgres means rewriting those functions in application code. |
| 2 | Email and password logins, server-side session cookies, a "must change password" flag, admin create / reset / delete with no emails sent | Supabase Auth | Admins create every login; nobody signs up. Existing users' ids (UUIDs) are foreign keys in nine tables. |
| 3 | Per-user access checks: admin vs member, sections (`sales`, `delivery`, `customers`), deal owner or admin, CS section, own chats only | Row Level Security plus checks in TypeScript | Most screens already check in TypeScript and read with a privileged key; user writes and some reads rely on RLS (03-application.md §7.8). Either keep RLS with a per-request user, or move every check into code. |
| 4 | A privileged server-side connection | Supabase secret key (`service_role`) | Syncs, jobs, the shared cache and admin actions. |
| 5 | A scheduler that POSTs to the app every 15 minutes with `Authorization: Bearer $CRON_SECRET` (four jobs, offset at :00, :02, :06, :09), plus five daily database jobs | `pg_cron` + `pg_net` + Vault | Without it nothing syncs, no tickets are suggested and no coaching runs. Schedules are in UTC today. |
| 6 | Jobs that can run about 5 minutes after answering 202 | Vercel functions with `after()`, 300 s limit | Sync, suggestions and coaching are written around a 240 s / 200 s budget. |
| 7 | A shared cache with tag invalidation across every server instance | Vercel's handler for `"use cache: remote"` | Without it, each instance serves its own copy up to 15 minutes stale after a sync or a settings change. Needs a `cacheHandlers.remote` config backed by Redis or similar if more than one instance runs. |
| 8 | Streaming responses through the proxy or load balancer | Vercel | The chat assistant and page streaming. |
| 9 | Secret storage for the env vars | Vercel and Supabase settings | Names in 04-integrations-and-hosting.md §2. |
| 10 | Git-based deploys running `npm run check` | Vercel | Node 24. |

What does **not** change: HubSpot, Aircall and Anthropic code; the pure business-logic
modules (forecast, zones, targets, metrics, customers, delivery, rigor) and their tests; the
cron routes' `CRON_SECRET` check.

## Decisions to make first

| Decision | Options | Recommendation |
|---|---|---|
| Database | Managed Postgres (AWS RDS / Aurora, Google Cloud SQL, Neon, Azure), or a non-Postgres store | **Managed Postgres.** The schema, functions, indexes and locks port almost as they are; a non-Postgres store means rewriting the SQL layer and the sync's guarantees. |
| Data access in code | Keep `supabase-js`-style query builder via a PostgREST-compatible layer, or replace with a SQL client / ORM (e.g. Drizzle, Kysely, `pg`) | A SQL client or query builder. It removes the 1,000-row paging workarounds. Every `.from()` and `.rpc()` call site is listed in 03-application.md §7. |
| Auth | A hosted provider (Auth0, Clerk, Cognito, Firebase Auth) or a library in the app (Auth.js / Better Auth / Lucia-style with our own users table) | Pick one that can import bcrypt password hashes and keep our user UUIDs; otherwise plan a forced password reset for every login (there are only a handful). |
| Access checks | Keep Postgres RLS (set the user id per transaction) or move all checks into application code | Moving into code is simpler to reason about: the shared cache already bypasses RLS. If RLS is dropped, port every rule in 02-database.md §5 into the server actions and loaders first, with tests. |
| Scheduler | Vercel Cron (paid plan), cloud scheduler (EventBridge, Cloud Scheduler), GitHub Actions, a worker process, or `pg_cron` on the new Postgres | Whatever runs next to the new host. It only has to send authenticated POSTs; the daily cleanups can become SQL run by the same scheduler. |
| Hosting | Stay on Vercel, or move to a Node host (container on Cloud Run / ECS / Fly / Render) | If moving, run `next start` as a long-lived service and add a shared cache handler if there is more than one instance. |
| When | A quiet day with no onboarding or CS handovers in flight | The dashboard can be read-only for an hour during cutover. |

## Suggested order of work

Each step leaves the dashboard working.

1. **Baseline the schema.** `pg_dump --schema-only` the live `public` schema (don't replay
   the 30 migration files) and diff it against 02-database.md §2–5. Decide the target's
   migration tool and commit the baseline as migration 1.
2. **Stand up the new database** and load the baseline, including `supabase/functions.sql`.
   Replace `auth.uid()` / `auth.jwt()` in functions and policies with the chosen mechanism
   (or drop RLS per the decision above).
3. **Introduce a data-access layer** in the app behind the existing call sites
   (03-application.md §7): one module for the privileged connection, one for per-user
   queries. Swap call sites in groups (syncs and jobs, cache readers, screens, server
   actions), running `npm run check` after each.
4. **Replace auth.** New login, session, proxy check and `must_change_password` flow;
   Settings → Logins on the new admin API; repoint the nine `auth.users` foreign keys to the
   new users table; create profiles in `addPerson` instead of a trigger.
5. **Replace the scheduler.** Four HTTP jobs and five daily SQL jobs (02-database.md §6).
   Run it against a staging deploy first; check the Logs page shows sync runs.
6. **If leaving Vercel:** deploy `next start` on the new host, configure the shared cache
   handler, per-route timeouts and unbuffered streaming, and move env vars
   (04-integrations-and-hosting.md §4).
7. **Replace the Supabase-specific monitoring** on the Logs page (`debug_scheduler`,
   `debug_usage`, `db_usage_share`, usage snapshots) or drop it.
8. **Rehearse the data move** into staging (next section) and run the checks below.
9. **Cut over** (below), then remove `@supabase/*`, the Supabase env vars and the docs that
   mention them.

## Moving the data

About 169,000 rows (02-database.md §8). Two kinds:

| Kind | Tables | How |
|---|---|---|
| The dashboard's own data: can't be rebuilt | `profiles`, `team_members`, `app_settings` (forecast rules, funnel baselines, rigor, **sales targets**), `deal_overrides`, `deal_reconnects`, `cs_checklist_tasks`, `cs_checklist_done`, `ticket_suggestions` (the record of what Claude suggested and who decided), `coaching_runs`, `coaching_feedback`, `chat_conversations` / `chat_messages`, `app_logs`, `usage_snapshots`, and the users with their password hashes | Copy with `pg_dump --data-only` for these tables and restore. Keep the UUIDs. |
| Copies of HubSpot and Aircall | `hubspot_*`, `aircall_*`, `sync_state`, `sync_runs` | Copy them too (faster and keeps Aircall history the sync may not re-read), or rebuild by clearing `sync_state` and letting the sync re-read HubSpot. Aircall calls only refill as far back as the Aircall sync reads, so copy `aircall_calls` and `aircall_call_matches`. |

Order: users first (so foreign keys resolve), then the rest. Reset identity sequences
(`sync_runs_id_seq` and others) to the max id after loading.

## Cutover

1. Announce a short freeze: no Start onboarding, Start Customer Success, new tickets or
   settings changes during the window (they write to HubSpot or the dashboard's own tables).
2. Disable the Supabase cron jobs (`select cron.unschedule(...)`) so no sync or job writes
   to the old database.
3. Take the final data dump and load it into the new database.
4. Point the app at the new database and auth; deploy.
5. Start the new scheduler; trigger one HubSpot sync by hand and watch it finish.
6. Run the checks below. Keep the Supabase project read-only for a few weeks as a fallback
   before deleting it.

## Checking nothing was lost

- **Row counts** per table match the final dump.
- **Logins:** every person can log in; a new login is forced to change its password; admins
  can create, reset and delete logins; a member sees only their sections (try a sales-only
  and a CS-only login).
- **Numbers match** the old dashboard on the same day, screen by screen: Home money row;
  Pipeline forecast, "against the plan" (company target $206,194 for November 2026) and
  pipeline health; GTM zones and calling leaderboard; Onboarding board counts; Customer
  Success customers, asks, checklist and ticket counts.
- **Jobs:** HubSpot and Aircall syncs every 15 minutes with no overlaps; a new customer email
  produces a suggested ticket within about 15 minutes; coaching runs on a weekday evening
  (Pacific); the daily cleanups run.
- **Writes:** Start onboarding, Start Customer Success, New ticket and ticket status changes
  reach HubSpot once. A ticket from an email or suggestion is created once even when
  double-clicked (the `ticket_suggestions` claim).
- **Access rules** that used to be RLS still hold: a member can't change settings, mark
  someone else's deal pushed, read another person's chats or coaching, or read Logs.
- `npm run check` passes.

## Things to fix on the way

Found while writing these documents. None blocks the migration; each is cheaper to fix
during it.

| Item | Where | Fix |
|---|---|---|
| The live `forecast` setting still holds the retired `rampTargets`; `team_members.ramp_start_month` only drives labels and how far back zones go now | `app_settings`, Settings → Team | Drop `rampTargets` from the stored JSON; decide whether ramp start stays. |
| The live `funnel_baselines` row is missing `demo_scheduled_to_held` (the app falls back to the default) | `app_settings` | Save it once from Settings. |
| `sync_runs` (10,000+ rows), `usage_snapshots` and `cron.job_run_details` have no retention | Database | Add a cleanup job. |
| `cachedHubSpotCallOwners` asks for 5,000 rows but PostgREST caps at 1,000 | `src/lib/data/cached.ts` | Goes away with a SQL client; otherwise page it. |
| `ANTHROPIC_API_KEY` is missing from the committed `.env.example` | `.env.example` | Add it. |
| Hard-coded identities: admin emails in `bootstrap_admin_emails()`, one log-viewer email in `can_view_logs()`, HubSpot pipeline and stage ids | SQL functions, constants | Move to configuration or a settings table. |
| No migration runner: SQL files are pasted into the SQL editor by hand, with no record of which ran | `supabase/migrations` | Adopt a migration tool on the new platform. |
| Daily schedules are in UTC, so they shift an hour with daylight saving | Scheduler | Schedule in `America/Los_Angeles` if the new scheduler allows it. |
