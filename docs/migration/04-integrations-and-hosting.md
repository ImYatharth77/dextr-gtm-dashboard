# 4. Integrations and hosting

The dashboard talks to three outside services from server code: HubSpot (the source of
truth; read every 15 minutes and written by four actions), Aircall (calls, users and call
transcripts) and Anthropic Claude (the chat assistant, email-thread summaries, suggested
tickets and daily call coaching). It runs on Vercel as a standard Next.js 16.4 app with no
`vercel.json`; the only Vercel-specific behaviour it relies on is the managed remote cache
behind `"use cache: remote"`, `after()` keeping functions alive after a response, and the
300-second function limit the jobs are budgeted around. Scheduling is not on Vercel: Supabase
`pg_cron` + `pg_net` call the app's routes. This file lists each integration with what it
reads and writes, every environment variable, how hosting and deploys work, and concrete
checklists for leaving Vercel and leaving Supabase. The app's internals are in
[03-application.md](03-application.md); the database is in [02-database.md](02-database.md).

## Contents

1. [External services](#1-external-services)
   - [HubSpot](#11-hubspot)
   - [Aircall](#12-aircall)
   - [Anthropic Claude](#13-anthropic-claude)
   - [Google Fonts](#14-google-fonts)
   - [Not integrated: Gmail, DocuSign, others](#15-not-integrated-gmail-docusign-others)
2. [Environment variables](#2-environment-variables)
3. [Hosting and deploys](#3-hosting-and-deploys)
4. [If we leave Vercel](#4-if-we-leave-vercel)
5. [If we leave Supabase](#5-if-we-leave-supabase)

---

## 1. External services

### 1.1 HubSpot

| Item | Detail |
|---|---|
| Auth | Private app ("legacy app") access token, `HUBSPOT_ACCESS_TOKEN`, sent as `Authorization: Bearer`. Portal id `246825678` is hard-coded only for deep links (`src/lib/hubspot/links.ts`). |
| Client | `src/lib/hubspot/client.ts` (`HubSpotClient`), plain `fetch`, base `https://api.hubapi.com`, date-versioned paths with `API_VERSION = "2026-09"` (`/crm/objects/2026-09/...`, `/crm/associations/2026-09/...`, `/crm/owners/2026-09`, `/crm/pipelines/2026-09/...`). |
| Rate-limit pacing | General requests at most one per 110 ms (~9/s, under 100 per 10 s per app); search requests one per 260 ms (~4/s, under 5/s) and also book a general slot. Retries 429 and 5xx up to 6 attempts, honouring `Retry-After`, else exponential backoff (1 s doubling to 16 s). Creates and updates are never retried (`retry = false`) so a lost reply can't create a second record. Search pages are 200 records; searches restart before HubSpot's 10,000-result cap. `requestCount` is recorded in each sync run's counts. Errors are turned into actionable messages, including the missing scopes from 403 responses. |
| Callers | `src/lib/sync/hubspot-sync.ts` (sync), `src/lib/delivery/start.ts`, `src/lib/customers/start.ts`, `src/lib/customers/ticket-create.ts`, `src/lib/customers/suggest.ts` (settling stuck tickets), `src/app/(dashboard)/customers/actions.ts` (`setTicketStatus`, `settleStuckSuggestion`). |

**Scopes needed** (from `SETUP.md` step 7 and the calls in code):

| Scope | Why |
|---|---|
| `crm.objects.deals.read` | Deals, deal pipelines and stages, `dealstage` history, deal associations. |
| `crm.objects.deals.write` | Start onboarding and Start Customer Success create deals and deal associations. |
| `crm.objects.companies.read` | Companies and their associations. |
| `crm.objects.contacts.read` | Contacts; in this portal it also covered calls, meetings, notes and tasks. |
| `crm.objects.owners.read` | Owners (active and archived). |
| `sales-email-read` | Logged emails (body, from/to). |
| `tickets` (or `crm.objects.tickets.read` and `.write`) | Read tickets and ticket pipelines; create tickets, change status, associate tickets with deals, companies, contacts and emails. |

**Objects read** (sync, every 15 minutes; properties in `PROPERTIES`, `src/lib/hubspot/mappers.ts`):

| Object | Properties of note |
|---|---|
| Owners | id, email, first/last name, userId, archived. |
| Deal pipelines / stages | id, label, display order, probability, isClosed. |
| Ticket pipelines / statuses | id, label, display order, `ticketState`. |
| Companies | name, domain, city, state, phone, owner, merged ids, custom `property_pms`, `property_type`, `number_of_rooms`. |
| Contacts | first/last name, email, job title, phone, mobile, company, owner, merged ids. |
| Deals | standard fields (name, pipeline, stage, amount, currency, owner, create/close dates, `hs_next_step`, `notes_next_activity_date`, `hs_next_meeting_start_time`, `notes_last_contacted`, `closed_lost_reason`, `dealtype`) and Dextr's custom properties: `next_step_date`, `resurface_after_days`, `delivery_owner`, `start_date`, `target_date`, `completed_date`, `health`, `latest_update`, `links`, `deal_source`, `closed_by`, `dextr_products`, `contract_duration`, `cs_live_since`, `cs_review_status`, `cs_review_asked_on`, `cs_testimonial_status`, `cs_testimonial_asked_on`, `cs_upsell_status`, `cs_upsell_asked_on`. Plus `dealstage` property history (batch read). |
| Tickets | subject, content, pipeline, stage, priority, owner, create date, closed date. |
| Calls, emails, meetings, notes, tasks | Timestamp, owner, title/subject, body/text, direction, status, call disposition, duration, numbers, `hs_call_external_id` (Aircall id), meeting times and outcome, task status. Bodies truncated to 20,000 characters. |
| Associations | contact→company; deal→company/contact/deal; ticket→deal/company/contact; each activity→deal/contact/company. |
| Deleted records | `GET /crm/objects/{type}?archived=true` (not supported for meetings), plus a full id comparison for meetings and deals. |

**Objects written** (only on a person's action):

| Action | HubSpot writes |
|---|---|
| Start onboarding | Create deal (`dealname`, `pipeline` = Onboarding, first stage, `hubspot_owner_id`, `delivery_owner`); associate it with the won deal, its companies and contacts. |
| Start Customer Success | Create deal (`dealname`, `pipeline` = CS, first stage, `hubspot_owner_id`, `cs_live_since`); associate with the onboarding deal, companies, contacts. |
| Create ticket | Create ticket (`subject`, `content`, `hs_pipeline` = `0`, first open status, optional `hs_ticket_priority`, `hubspot_owner_id`); associate with the CS deal, its companies, contacts and the source email. |
| Change ticket status | `PATCH` ticket `hs_pipeline_stage`. |

**Pipeline and stage ids hard-coded in the app:**

| Constant | Value | File |
|---|---|---|
| `SALES_PIPELINE` | `default` | `src/lib/data/base.ts` |
| `ONBOARDING_PIPELINE` | `2643252954` | `src/lib/data/base.ts` |
| `CS_PIPELINE` | `2660655830` | `src/lib/data/base.ts` |
| `TICKET_PIPELINE` (Support Pipeline) | `0` | `src/lib/data/base.ts` |
| Sales stages (`HUBSPOT_STAGE_KEYS`) | `4231457510` Qualified Opp, `appointmentscheduled`, `qualifiedtobuy`, `presentationscheduled`, `contractsent`, `closedwon`, `closedlost` | `src/lib/forecast/engine.ts` |
| `GO_LIVE_STAGE` (Onboarding) | `4494421693` | `src/lib/delivery/load.ts` |
| `HANDED_TO_CS_STAGE` (Onboarding) | `4498607814` | `src/lib/customers/load.ts` |
| `AT_RISK_STAGE` (CS) | `4520909504` | `src/lib/customers/load.ts` |
| `CHURNED_STAGE` (CS) | `4520909509` | `src/lib/company/load.ts` |
| `EXPANSION` deal type | `existingbusiness` | `src/lib/data/base.ts` |

The same pipeline ids also appear in SQL (RLS and functions); see 02-database.md.

### 1.2 Aircall

| Item | Detail |
|---|---|
| Auth | API key: `AIRCALL_API_ID` + `AIRCALL_API_TOKEN`, sent as HTTP Basic. Webhook: `AIRCALL_WEBHOOK_TOKEN` compared with the `token` field in each payload. |
| Client | `src/lib/aircall/client.ts` (`AircallClient`), base `https://api.aircall.io`. One request every 550 ms (~109 a minute, under Aircall's 120 per minute per company), retries on 429/5xx, 50 per page, restarts before the 10,000-result cap. |
| Endpoints | `GET /v1/users` (sync), `GET /v1/calls?from=&order=asc` (sync), `GET /v1/calls/{id}/transcription` (coaching; 404 = no transcript, which Aircall only makes for calls over a minute). |
| Webhook | `POST /api/webhooks/aircall` with events `call.created`, `call.answered`, `call.hungup`, `call.ended` configured in Aircall; upserts the call into `aircall_calls`. Optional: the 15-minute sync covers it. |
| Data | `aircall_users` (id, email, name, availability), `aircall_calls` (direction, times, talk seconds, numbers, user). Reps are matched to HubSpot owners and dashboard logins by email. Calls are matched to deals by phone number in SQL (`refresh_call_matches`). |
| Writes to Aircall | None. |

### 1.3 Anthropic Claude

SDK `@anthropic-ai/sdk` 0.131.0. Key `ANTHROPIC_API_KEY` (the thread summary uses
`new Anthropic()` with no arguments, which reads the same variable from the environment).

| Feature | Where | Model | API usage | Prompt |
|---|---|---|---|---|
| Chat assistant | `src/app/api/chat/route.ts`, `src/lib/chat/engine.ts` | `claude-sonnet-5-5` (`src/lib/chat/prompt.ts`) | Messages API, streaming, tool use (up to 6 tool rounds, then answer without tools), 1,500 max tokens per round; the rules system block uses `cache_control: ephemeral` | `RULES` and `contextBlock()` in `src/lib/chat/prompt.ts`; tools in `src/lib/chat/tools.ts`. Read-only; declines off-topic questions. |
| Email-thread summary | `src/app/(dashboard)/(gtm)/deals/thread-actions.ts` | `claude-opus-5-5` | `beta.messages.create`, `output_config.effort: "low"`, beta `server-side-fallback-2026-07-01` with `fallbacks: "default"` (another model answers if Claude refuses), 16,000 max tokens; result cached with `"use cache: remote"` for up to 90 days, so repeat clicks are free | `SYSTEM` in the same file. Thread capped at 100 emails / 200,000 characters. |
| Suggested tickets | `src/lib/customers/suggest.ts` | `claude-opus-5-5` (`src/lib/customers/suggest-rules.ts`) | `beta.messages.create`, effort low, JSON-schema structured output, server-side fallback beta, 4,000 max tokens; at most 20 emails per 15-minute run | `SYSTEM`, `SCHEMA`, `triagePrompt()` in `suggest-rules.ts`. |
| Call coaching | `src/lib/coaching/run.ts`, `prompt.ts` | `claude-opus-5-5` (`src/lib/coaching/prompt.ts`) | Message Batches API (`messages.batches.create`, `retrieve`, `results`), one request per rep per weekday, effort high, JSON-schema output, 16,000 max tokens, cached system prompt | `SYSTEM` (including the approved facts reps are checked against) and `SCHEMA` in `prompt.ts`. Roughly $0.05–0.10 per rep per day (SETUP.md). |

**Usage and cost logging:**

- Coaching stores each rep's token `usage` on `coaching_feedback.usage` and run totals
  (input, output, cache read, cache write) in `coaching_runs.counts.usage`.
- Chat: per-person rate limits (30 questions per 10 minutes, 300 per day), counted from
  `chat_messages`; the Logs page shows question and people counts (`chat_usage`), never
  content. The engine computes token usage but the route does not store it.
- Thread summaries and suggested tickets: no token usage is stored; suggestion runs record
  counts (checked, suggested, failed) in `sync_runs` (source `tickets`).
- SETUP.md asks for a monthly spend limit on the key in the Anthropic console.
- Failures are logged to `app_logs` (sources `chat`, `server`, `tickets`, `coaching`).

### 1.4 Google Fonts

`src/app/layout.tsx` loads Geist and Host Grotesk with `next/font/google`, which downloads
the fonts at build time and self-hosts them. The build machine needs internet access to
Google Fonts.

### 1.5 Not integrated: Gmail, DocuSign, others

- **Gmail / Google**: no direct integration. Emails come from HubSpot (reps' Gmail connected
  to HubSpot logs them). The "Gmail logging" check in Settings → Team is about whether a
  person's email reaches HubSpot.
- **DocuSign**: not in `src/`. DocuSign appears only as automated mail filtered out of email
  threads (`src/lib/activity/threads.ts`). The working tree has uncommitted additions to
  `.env.example` and `SETUP.md` (`DOCUSIGN_INTEGRATION_KEY`, `DOCUSIGN_USER_ID`,
  `DOCUSIGN_ACCOUNT_ID`, `DOCUSIGN_BASE_URI`, `DOCUSIGN_AUTH_SERVER`, `DOCUSIGN_PRIVATE_KEY`)
  for planned contract work; no code reads them yet.
- No email sending (no SMTP, no invites, no password-reset emails), no analytics, no error
  tracking service, no object storage, no payments.

---

## 2. Environment variables

Every `process.env.X` in `src/` (found by grep), cross-checked with the committed
`.env.example`. Names only; values live in `.env.local` (ignored by git) and the Vercel
project settings.

| Variable | Used in | Purpose | Required? | Exposure | Issued by |
|---|---|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `src/lib/env.ts` → server client, proxy, admin client, password check | Supabase project URL | Required (app won't start a request without it) | Public (inlined into the bundle, though no browser code uses it today) | Supabase project settings |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `src/lib/env.ts` | Publishable (anon) key for session clients | Required | Public | Supabase API keys |
| `SUPABASE_SECRET_KEY` | `src/lib/supabase/admin.ts` | Secret (service role) key: bypasses RLS; shared cache, syncs, jobs, admin user management, logs | Required | Server only | Supabase API keys |
| `HUBSPOT_ACCESS_TOKEN` | `hubspot-sync.ts`, `delivery/start.ts`, `customers/start.ts`, `customers/ticket-create.ts`, `customers/suggest.ts`, `customers/actions.ts` | HubSpot private app token | Required for sync and HubSpot writes (sync returns `skipped` without it) | Server only | HubSpot private app |
| `CRON_SECRET` | `src/lib/sync/route-handler.ts` (`hasCronSecret`, also used by coaching and tickets routes) | Bearer secret the scheduler sends; must equal Supabase Vault `cron_secret` | Required for scheduled jobs | Server only | Generated locally (random 32 bytes) |
| `AIRCALL_API_ID` | `aircall-sync.ts`, `coaching/run.ts` | Aircall API key id | Optional (Aircall sync skipped and coaching can't read transcripts without it) | Server only | Aircall Company settings → API Keys |
| `AIRCALL_API_TOKEN` | same | Aircall API key token | Optional, paired with the id | Server only | Aircall |
| `AIRCALL_WEBHOOK_TOKEN` | `src/app/api/webhooks/aircall/route.ts` | Token that incoming webhook payloads must carry | Optional (webhook rejects everything without it) | Server only | Aircall webhook settings |
| `ANTHROPIC_API_KEY` | `api/chat/route.ts`, `deals/thread-actions.ts` (implicit via SDK), `customers/suggest.ts`, `coaching/run.ts` | Claude API | Optional for the core dashboard; required for chat, summaries, suggested tickets, coaching (each fails with a clear message without it) | Server only | Anthropic console |
| `NEXT_RUNTIME` | `src/instrumentation.ts` | Set by Next.js (`nodejs` / `edge`); only log on Node | Set by the framework | – | Next.js |

Notes:

- `ANTHROPIC_API_KEY` is missing from the committed `.env.example` but documented in
  `SETUP.md` ("The assistant"). Every other variable above is in `.env.example`.
- The uncommitted `DOCUSIGN_*` names in the working copy of `.env.example` are not read by any
  code.
- `process.env.NAME` in `src/lib/env.ts` is a comment, not a variable.
- The Anthropic SDK also honours its own optional variables (for example a base URL) if set;
  none are set by this project.
- Supabase Vault holds two values the scheduler uses: `app_url` (the deployed base URL) and
  `cron_secret` (same as `CRON_SECRET`). They are database secrets, not app env vars.

---

## 3. Hosting and deploys

### 3.1 Vercel project assumptions

| Item | Today |
|---|---|
| Project | Vercel, Next.js preset, Node 24 (`"engines": { "node": "24.x" }` in `package.json`). Production URL `https://dextr-gtm-dashboard.vercel.app` (also stored in Supabase Vault as `app_url`). Hobby (free) plan at the start; the Logs page links to the project's usage page and mentions Hobby limits. |
| Config files | `next.config.ts` only. No `vercel.json`, no Vercel SDK packages, no Edge runtime routes, no region setting (Vercel's default region applies), no image optimisation config. |
| Next.js features in use | `cacheComponents: true` (Cache Components / partial prerendering with `connection()` and `Suspense`), `partialPrefetching: true`, `"use cache: remote"`, `cacheLife`, `cacheTag`, `updateTag`, `revalidateTag(tag, { expire: 0 })`, `refresh()`, `after()`, the `proxy.ts` convention, `instrumentation.ts` / `instrumentation-client.ts`, redirects and headers in config, `next/font/google`. |
| Function durations | `maxDuration = 300` on `/api/sync/hubspot`, `/api/sync/aircall`, `/api/coaching/run`, `/api/tickets/suggest`; `maxDuration = 120` on `/api/chat`. Everything else uses the platform default. The syncs stop starting work at 240 s and the ticket job at 200 s so they finish inside 300 s; run locks treat a run older than 10 minutes as crashed. |
| `after()` | Cron routes return 202 and keep working in `after()`. Vercel implements this with `waitUntil`, bounded by `maxDuration`. |
| Remote cache | `"use cache: remote"` entries are stored in Vercel's managed remote cache and shared by all instances; `revalidateTag` / `updateTag` expire them for every instance. |
| Streaming | `/api/chat` streams NDJSON (`ReadableStream`, `X-Accel-Buffering: no`). Pages stream with Suspense. |
| Logs | Vercel's runtime logs (kept briefly on Hobby) plus the app's own `app_logs` table via `instrumentation.ts`. |
| Cron | Not Vercel Cron. Supabase `pg_cron` calls the app's URLs (next section). |

### 3.2 Scheduling dependency on Supabase

Supabase `pg_cron` runs `trigger_hubspot_sync()` (every 15 minutes), `trigger_aircall_sync()`
(:02, :17, :32, :47), `trigger_ticket_suggestions()` (:06, :21, …) and
`trigger_coaching_run()` (:09, :24, …). Each does `net.http_post` to
`<vault app_url>/api/...` with `Authorization: Bearer <vault cron_secret>` and a 15-second
timeout, and the app answers 202. If the deployed URL changes, `app_url` in Vault must change
with it, or every scheduled job silently stops (the Logs page's scheduler panel,
`debug_scheduler`, shows pg_net responses). SQL details are in 02-database.md.

### 3.3 Build, test and deploy

| Command | What it does |
|---|---|
| `npm install` | Installs dependencies (`package-lock.json`). |
| `npm run dev` | `next dev` on http://localhost:3000 (Turbopack). Rewrites the `AGENTS.md` block. |
| `npm run build` / `npm start` | Production build and server. |
| `npm run typecheck` | `next typegen && tsc --noEmit`. |
| `npm run lint` | ESLint (`eslint-config-next`). |
| `npm test` | Vitest unit tests. |
| `npm run check` | typecheck, lint, tests and build, in that order. |

Deploys: Vercel's Git integration builds every push; a push to `main` deploys to production
(other branches get preview deployments). There is no CI workflow in the repo
(`.github/` doesn't exist), so `npm run check` is run by hand before pushing. Database
changes are not deployed automatically: SQL in `supabase/migrations` and
`supabase/functions.sql` is pasted into the Supabase SQL editor before deploying code that
needs it (SETUP.md). New environment variables only take effect after a redeploy.

---

## 4. If we leave Vercel

| # | What Vercel provides today | Where in the code | What the new host must provide |
|---|---|---|---|
| 1 | Shared remote cache for `"use cache: remote"`, with tag invalidation across instances | `src/lib/data/cached.ts` (all functions), `src/lib/sync/status.ts`, `src/app/(dashboard)/(gtm)/deals/thread-actions.ts` (`summarize`); invalidation in `src/lib/sync/route-handler.ts`, `src/lib/delivery/start.ts`, `src/lib/customers/start.ts`, and every action calling `updateTag` | Configure `cacheHandlers.remote` in `next.config.ts` with a handler backed by shared storage (Redis, Memcached, DynamoDB, etc.) that implements tag expiry, per `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/cacheHandlers.md`. Without it Next.js uses an in-memory LRU per process: fine for a single long-running instance, but with several instances a sync's `revalidateTag` only clears the instance that ran it, so others serve data up to 15 minutes old and saved settings may not show at once. Also update the comment in `cached.ts`. |
| 2 | `after()` running work after the 202 response (via `waitUntil`) | `src/lib/sync/route-handler.ts`, `src/app/api/coaching/run/route.ts`, `src/app/api/tickets/suggest/route.ts` | A long-running Node server (`next start`) supports `after()` natively; drain pending work on shutdown (SIGTERM + grace period). On another serverless platform, provide a `waitUntil` implementation or switch the cron routes to do the work synchronously / hand it to a queue or worker. |
| 3 | Function time limit of 300 s, and the job budgets built around it | `DEFAULT_BUDGET_MS` (240 s) in `hubspot-sync.ts` and `aircall-sync.ts`; `BUDGET_MS` (200 s) in `customers/suggest.ts`; 10-minute stale-run rules in `begin_sync_run` and `coaching/run.ts`; `maxDuration` exports | Allow at least 300 s per job request (or run jobs in a worker). Budgets can be raised if the host allows more; keep the stale-run thresholds above the real limit. |
| 4 | `maxDuration` route config | Five route files (section 3.1) | Equivalent per-route timeouts on the new host or its load balancer (chat needs ~120 s and streaming without buffering). |
| 5 | Streaming responses | `/api/chat` and Suspense page streaming | Proxy / load balancer that does not buffer responses (`X-Accel-Buffering: no` is already sent for nginx). |
| 6 | HTTPS URL the scheduler calls | Supabase Vault `app_url`; `SETUP.md` steps 10 and 14 | Update `app_url` (or the new scheduler's target) and Aircall's webhook URL to the new domain. |
| 7 | Environment variables and redeploy-on-change | Section 2 | Same names in the new host's secret store. |
| 8 | Git-push deploys and preview deployments | – | New CI/CD: install, `npm run check`, deploy `main`. Node 24. |
| 9 | Build-time network for Google Fonts | `src/app/layout.tsx` | Outbound internet during build, or switch to `next/font/local`. |
| 10 | Runtime logs | `src/instrumentation.ts` already copies server errors to `app_logs` | Optional platform logging; `console.log` from cron runs ("Scheduled hubspot sync: …") goes to stdout. |
| 11 | Static asset serving, proxy (middleware) execution | `src/proxy.ts` matcher, `src/app/icon.svg` (there is no `public/` folder) | Standard `next start` handles these; if a CDN fronts it, it must not cache responses carrying `Set-Cookie` (the proxy copies Supabase's no-cache headers onto responses). |
| 12 | Hard-coded mentions of Vercel | Comments in `hubspot-sync.ts`, `aircall-sync.ts`, `customers/suggest.ts`, `coaching/run.ts`, `env.ts`, `supabase/admin.ts`, `instrumentation.ts`; the Vercel usage link in `src/app/(dashboard)/logs/logs-view.tsx` | Update text and the Logs page link. |

Nothing else in the code imports a Vercel package or reads a Vercel-specific environment
variable.

## 5. If we leave Supabase

| # | What Supabase provides today | Where in the code | What must replace it |
|---|---|---|---|
| 1 | **Auth: email/password logins and sessions** (`@supabase/ssr` cookies, JWT verification and refresh with `getClaims`) | `src/proxy.ts`, `src/lib/supabase/server.ts`, `src/lib/auth.ts`, `src/app/(auth)/actions.ts`, every `auth.getClaims()` in `src/app/api/**` and `src/lib/sync/route-handler.ts` | An auth provider or library with password sign-in, server-side session cookies refreshed in the proxy, a way to read the user id, email and a per-user flag (`must_change_password`) on the server, sign-out (this device and everywhere), and login rate limiting (Supabase returns 429 today). Existing password hashes live in Supabase's `auth.users`; plan either a hash export/import or a forced reset for every user. |
| 2 | **Auth admin API** | `src/app/(dashboard)/settings/actions.ts`: `createUser` (with confirmed email and metadata), `getUserById`, `updateUserById` (password + metadata), `deleteUser` | Equivalent server-side user management. Deleting a user must also delete their `profiles` row and chats (`on delete cascade` from `auth.users` today) and null out "done by" / "triggered by" references (`on delete set null` on `deal_reconnects`, `cs_checklist_done`, `sync_runs`, and others; see 02-database.md). Those foreign keys point at `auth.users` and must be repointed to the new users table. |
| 3 | **`auth.users` triggers** that create and update `profiles` and pick bootstrap admins | `handle_new_user`, `handle_user_email_change`, `bootstrap_admin_emails` in `supabase/functions.sql` | Create the profile in `addPerson` (or a hook of the new auth system) and keep emails in sync. |
| 4 | **JWT claims inside SQL** (`auth.uid()`, `auth.jwt() ->> 'email'`) used by RLS and functions | `can_view_logs`, `is_member`, `is_admin`, `has_section`, `can_override_deal`, `log_browser_error`, set-name triggers (02-database.md) | Either pass the user into the database per request (e.g. set a session variable for RLS in plain Postgres) or move these checks into app code. |
| 5 | **Row Level Security as the enforcing layer for session-client queries** | Every "Session" row in 03-application.md section 7, notably chat, coaching, overrides / reconnects, checklist, ticket suggestions, logs, Settings writes, and section-filtered reads on account / deal / project / customer / search pages | Keep RLS (Postgres policies with a per-request user context) or add explicit checks in code before each query. 03-application.md section 7.8 lists what depends on it. |
| 6 | **Secret-key client that bypasses RLS** | `src/lib/supabase/admin.ts` and every "Secret" row in 03 section 7 (cache, syncs, jobs, ticket and deal creation, admin actions, logging) | A privileged database connection used only by server code. These paths already rely on code checks only. |
| 7 | **PostgREST query API** (`.from().select().eq().in().ilike().order().range()`, `.upsert(onConflict, ignoreDuplicates)`, `.rpc()`) | Every file in 03 section 7. `src/lib/read-all.ts` and `cachedRpcAll` page around PostgREST's 1,000-row limit | A database client or ORM. The 1,000-row paging becomes unnecessary; error codes the code checks (`23505` unique violation, `42501` RLS denial, `42P01` / `PGRST205` missing table, `PGRST116` no row) must be mapped. |
| 8 | **Database functions** called with `.rpc()` | `save_settings`, `emails_logged_since`, `aircall_call_stats`, `email_stats`, `person_activity`, `deal_activities`, `deal_activity_summary`, `deal_activity_counts`, `cs_customer_emails`, `email_reaches_deal`, `refresh_call_matches`, `begin_sync_run`, `sync_replace_stage_history`, `sync_replace_links`, `sync_absorb_merged`, `log_browser_error`, `can_view_logs`, `is_member`, `debug_scheduler`, `debug_usage`, `db_usage_share`, `chat_usage` | Port to the new Postgres (they are plain PL/pgSQL / SQL in `supabase/functions.sql`) or reimplement in code. Atomic ones (`save_settings`, `sync_replace_*`, `sync_absorb_merged`, `begin_sync_run`) need transactions. |
| 9 | **Scheduler: `pg_cron` + `pg_net`** calling the app | `trigger_*` functions and `cron.schedule` calls in `supabase/functions.sql` and migrations; routes `/api/sync/hubspot`, `/api/sync/aircall`, `/api/tickets/suggest`, `/api/coaching/run` | Any scheduler that sends `POST` with `Authorization: Bearer $CRON_SECRET` on the same cadence (every 15 minutes, offset 0/2/6/9). The app side needs no change. Database-only daily jobs (log, chat, coaching, suggestion clean-ups; usage snapshot) need a database scheduler or app jobs. |
| 10 | **Vault** for `app_url` and `cron_secret` | `trigger_*` functions | The new scheduler's own secret storage. |
| 11 | **Supabase-specific monitoring** | Logs page: `debug_scheduler` (reads `cron.job_run_details` and `net._http_response`), `debug_usage` / `db_usage_share` / `take_usage_snapshot` (size vs the Free Plan's 500 MB), `src/lib/usage.ts`, `logs-view.tsx`, account menu warning in `top-nav.tsx` | Replace or drop: scheduler visibility from the new scheduler, and size limits for the new database plan. |
| 12 | **Environment variables** | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` in `src/lib/env.ts`, `src/lib/supabase/admin.ts` | New connection settings. Error messages in `env.ts` and `admin.ts` name the old variables. |
| 13 | **Packages** | `@supabase/ssr`, `@supabase/supabase-js` in `package.json`; `SupabaseClient` types in 14 `src/lib` files (`account/page.ts`, `activity/account.ts`, `chat/tools.ts`, `coaching/run.ts`, `customers/page.ts`, `customers/suggest.ts`, `customers/suggestions.ts`, `customers/ticket-create.ts`, `delivery/project.ts`, `read-all.ts`, `search/load.ts`, `settings-load.ts`, `sync/db.ts`, `sync/hubspot-sync.ts`) | Replace the type and client. Test mocks in `src/lib/sync/route-handler.test.ts`, `src/lib/logs.test.ts`, `src/lib/sync/cursor.test.ts` mock the Supabase modules. |
| 14 | **Postgres extensions and schema** | 02-database.md | Same Postgres version features used by the migrations (`pg_cron`, `pg_net`, `vault` are Supabase-provided). |
| 15 | **Docs and setup** | `SETUP.md`, `README.md`, Logs page messages that tell admins to run a Supabase migration (`logs/page.tsx`, `coaching/page.tsx`, `api/chat/route.ts`) | Update instructions and messages. |

What does not need to change when leaving Supabase: HubSpot, Aircall and Anthropic code; the
business-logic modules in `src/lib/*/build.ts`, `engine.ts`, `rules` files (pure, tested);
the cron route handlers' auth (`CRON_SECRET`).
