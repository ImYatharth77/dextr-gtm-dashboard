# 3. The application

The dashboard is a single Next.js 16.4 App Router app (React 19, TypeScript, Node 24) with
`cacheComponents` turned on. Pages are async server components that read data on the
server; interactive parts (filters, tabs, forms, the chat panel) are client components.
Every change a person makes goes through a server action; the scheduler, the chat panel,
the browser error reporter and Aircall's webhook use route handlers under `src/app/api`.
Supabase does three jobs for the app: logins (Supabase Auth, cookies refreshed by
`src/proxy.ts`), the database (read through the user's own session, where Row Level
Security applies, or through the secret key, which bypasses it), and the scheduler that
calls the app's background routes. Shared reads go through a 15-minute tag-invalidated cache
(`src/lib/data/cached.ts`). This file describes every screen, action, route and job, the
business-logic modules, and lists every place the code touches Supabase, which is the core
list a migration replaces. The database itself (tables, RLS, functions, cron SQL) is in
[02-database.md](02-database.md); external services and hosting are in
[04-integrations-and-hosting.md](04-integrations-and-hosting.md).

## Contents

1. [Architecture](#1-architecture)
2. [Screens](#2-screens)
3. [Server actions](#3-server-actions)
4. [API routes](#4-api-routes)
5. [Background jobs](#5-background-jobs)
6. [Business-logic modules](#6-business-logic-modules)
7. [Every place the code touches Supabase](#7-every-place-the-code-touches-supabase)
8. [Auth flow](#8-auth-flow)
9. [Tests](#9-tests)

---

## 1. Architecture

### 1.1 Directory layout

| Path | What it is |
|---|---|
| `src/app/layout.tsx` | Root layout: fonts (`next/font/google`: Geist, Host Grotesk), `globals.css`, `robots: noindex`. |
| `src/app/(auth)/` | Logged-out pages: `login/`, `change-password/`, and their server actions in `actions.ts`. |
| `src/app/(dashboard)/layout.tsx` | The signed-in shell: `TopNav`, the page body, and the chat widget (only if the person has at least one section). |
| `src/app/(dashboard)/page.tsx` | Home (`/`), admins only. |
| `src/app/(dashboard)/(gtm)/` | Route group for GTM. Its `layout.tsx` adds the GTM sub-tabs (`gtm-tabs.tsx`: Overview, Deals, Pipeline, Coaching). Pages: `gtm/`, `deals/`, `pipeline/`, `coaching/`. |
| `src/app/(dashboard)/onboarding/`, `customers/`, `account/`, `search/`, `settings/`, `logs/`, `no-access/` | The other screens. |
| `src/app/(dashboard)/error.tsx`, `not-found.tsx` | Error boundary (reports the error to `/api/logs`) and 404 inside the shell. |
| `src/app/api/**/route.ts` | Route handlers (section 4). |
| `src/proxy.ts` | Next.js 16 "proxy" (the old `middleware.ts`): session refresh and login redirects on every request. |
| `src/instrumentation.ts` | `onRequestError`: every server error is written to `app_logs`. |
| `src/instrumentation-client.ts` | Browser `error` / `unhandledrejection` listeners that post to `/api/logs`. |
| `src/components/` | Shared UI: top nav, account menu, sync button, chat widget, filter bar, tabs, pagination, tooltips. |
| `src/lib/` | Everything else: data loaders, business rules (mostly pure functions with tests), the HubSpot/Aircall clients, syncs, auth helpers. |
| `supabase/` | SQL (migrations and `functions.sql`). Documented in 02-database.md. |

`next.config.ts` sets `cacheComponents: true`, `partialPrefetching: true`,
`poweredByHeader: false`, `turbopack.root`, four temporary (non-permanent) redirects (`/accounts` →
`/deals?view=all`, `/activity` → `/deals`, `/delivery` → `/onboarding`, `/company` → `/`) and
security headers on every path (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`, `X-Robots-Tag: noindex, nofollow`).

### 1.2 Server and client components

- Pages and layouts are server components. Data-reading parts are split into small async
  components wrapped in `<Suspense>` with a `Loading` fallback, and each starts with
  `await connection()` so it renders per request, never at build time (required under
  `cacheComponents`, because reading cookies or the clock is not allowed in the static shell).
- Client components (`"use client"`) are the screens' interactive halves: `deals-screen.tsx`,
  `delivery-screen.tsx`, `customers-screen.tsx`, `home-view.tsx`, `settings-form.tsx`,
  `person-forms.tsx`, `targets-panel.tsx`, `checklist.tsx`, `tickets.tsx`, `ticket-form.tsx`,
  `suggestions.tsx`, `timeline.tsx`, `deal-activity.tsx`, `reconnect.tsx`, `logs-view.tsx`,
  `gtm-tabs.tsx`, and in `src/components` the chat widget, sync button, account menu, nav
  links, filter bar and tabs. Filters and views live in the URL query string, so filtered
  views can be bookmarked.
- Client components never talk to Supabase. There is no browser Supabase client in the
  codebase (`src/lib/supabase/` has only `server.ts` and `admin.ts`). The browser only calls
  server actions and the app's own `/api/*` routes.

### 1.3 Server actions

All mutations are server actions in `actions.ts` files (listed in section 3). Every action
re-checks the caller itself (`requireProfile` / `requireSection` / `requireAdmin`) rather
than trusting the page. After a change, actions call:

- `updateTag(SETTINGS)` or `updateTag(SYNCED)` to expire the shared cache immediately, so
  the person sees their change in the same response;
- `refresh()` to refresh the client router. The code calls `refresh()` on every return path,
  including errors, because returning without it crashed Next.js 16.4 in dev mode with a
  cookies error (comment in `settings/actions.ts`).

`updateTag` and `refresh` are only allowed inside server actions; route handlers and library
code use `revalidateTag(tag, { expire: 0 })` instead (see `lib/sync/route-handler.ts`,
`lib/delivery/start.ts`, `lib/customers/start.ts`).

### 1.4 Route handlers

Route handlers under `src/app/api` serve: the scheduler (sync, coaching, ticket
suggestions), the Refresh button, the chat panel and its history, a deal's activity for an
expandable row, browser error logging, the Aircall webhook, and the "no profile" sign-out.
They check credentials themselves (session, `CRON_SECRET` or a webhook token): the proxy
lets every `/api/*` path through without a login redirect (`SELF_AUTH_PATHS` in
`src/lib/routes.ts`) so APIs answer with 401/403 JSON instead of a redirect.

### 1.5 The caching layer (`src/lib/data/cached.ts`)

The shared data every screen reads is cached across all users and server instances with the
`"use cache: remote"` directive. Key points:

| Item | Detail |
|---|---|
| Functions | `cachedRows(tag, table, columns, orderBy, where)` (every row of a table, paged 1,000 at a time via `lib/read-all.ts`), `cachedRpc(tag, fn, args)`, `cachedRpcValue(tag, fn, args)` (single JSON value), `cachedRpcAll(tag, fn, orderBy)` (paged RPC), `cachedSetting(key)` (one `app_settings` value), `cachedAircallConnected()`, `cachedHubSpotCallOwners(start, end)`, `cachedDealCompanies()`. |
| Tags | `SYNCED = "gtm-synced"`: HubSpot and Aircall data. `SETTINGS = "gtm-settings"`: settings, team roster, Pushed / inactive marks, reconnects, the CS checklist. |
| Lifetime | `cacheLife({ stale: 300, revalidate: 900, expire: 3600 })`: fresh for 15 minutes (one sync interval), never kept beyond an hour. |
| Credentials | Reads use the secret key (`createAdminClient()`), because one cache entry is shared by everyone and can't run as one person. RLS does not apply. |
| Access check | `cached.ts` does no access check itself. It must only be called through `src/lib/data/base.ts` (or loaders that call `requireMember()` / `requireSection()` first). `base.ts` wraps each table in a `React.cache` reader (`readDeals`, `readOnboardingDeals`, `readCsDeals`, `readStages`, `readStageHistory`, `readOverrides`, `readReconnects`, `readTeam`, `readHubSpotOwners`, `readDealLinks`, `readTickets`, `readTicketStages`, `readTicketLinks`, `readChecklistTasks`, `readChecklistDone`) that first runs `requireMember()` (the visitor must have a `profiles` row). Section checks are done by the loaders above them. |
| Invalidation, SYNCED | After every HubSpot or Aircall sync that is not `failed`, `lib/sync/route-handler.ts` calls `revalidateTag(SYNCED, { expire: 0 })`. Actions that write HubSpot data into the copy (start onboarding, start CS, create ticket, change ticket status) call `updateTag(SYNCED)` or `revalidateTag(SYNCED, { expire: 0 })`. The Aircall webhook does not invalidate the cache; its calls show within 15 minutes. |
| Invalidation, SETTINGS | `saveSettings`, `setTeamRemoved`, `importPlan`, `setLineSellers`, `setPushed`, `markReconnected` and every checklist action call `updateTag(SETTINGS)`. Profile/login changes are not cached and need no invalidation. |
| Other remote caches | `lib/sync/status.ts` (`cachedLastSynced`, tag `SYNCED`) and the email-thread summary in `deals/thread-actions.ts` (`summarize()`, keyed by the thread text, kept up to 90 days, no tag). |
| Per-request dedupe | `React.cache` (`cache()` from `react`) wraps the Supabase session client, `requireProfile`, `canViewLogs` and every loader so each runs once per request. |

On Vercel, `"use cache: remote"` uses Vercel's managed remote cache handler. Locally (and on
any host without a configured `cacheHandlers.remote`), Next.js falls back to an in-memory LRU
per process. See the "If we leave Vercel" checklist in 04.

Supabase limits a single select to 1,000 rows, which is why `readAll` pages with `.range()`
and orders by a unique column, and why counts are done in database functions
(`emails_logged_since`, `aircall_call_stats`, `email_stats`, `deal_activity_summary`).

### 1.6 The proxy (`src/proxy.ts`)

Runs before every request except Next internals and static files (matcher in the file):

1. Creates a Supabase SSR client on the request cookies and calls `auth.getClaims()`, which
   refreshes an expired session and rewrites the cookies. Refreshed cookies (and Supabase's
   no-cache headers) are copied onto any redirect, or the browser and server fall out of sync.
2. Not logged in and the path isn't public (`/login`) or an API path (`/api/*`): redirect to
   `/login?next=<path>`.
3. Logged in with `user_metadata.must_change_password = true` and not on `/change-password`
   or `/api/*`: redirect to `/change-password`.
4. Logged in and on `/login`: redirect to `/`.

The proxy only checks that a session exists. Profile, role and section checks happen in the
pages, loaders and actions (section 8).

---

## 2. Screens

Access columns refer to `src/lib/access.ts` section ids: `company` (labelled Home, admins
only), `sales` (GTM), `delivery` (Onboarding), `customers` (Customer Success). Admins have
every section; members have the sections an admin ticked (`profiles.sections`).
`requireSection(...)` redirects anyone without one of the listed sections to their own
landing page (`landingPath()`), or `/no-access` if they have none. The database enforces the
same section rules for direct reads (see 02-database.md).

### 2.1 Home (`/`)

- File: `src/app/(dashboard)/page.tsx`; loader `src/lib/company/load.ts` → `src/lib/company/build.ts`.
- Who: `company` section, i.e. admins (`loadCompany` calls `requireSection("company")`). Admins land here after login.
- Shows: Live MRR (sum of Amount on CS deals not Churned), Contracted not live (won new-business sales deals whose customer has no CS deal), Net new MRR this month (new + expansion − churned), forecast vs target; a lifecycle strip (pipeline → won waiting → onboarding → handed to CS waiting → live → at risk) with counts and MRR; hand-offs nobody picked up (won with no onboarding deal; handed to CS with no CS deal); a "Needs attention" table across all three teams. Links only go to sections the viewer has.
- Data: `readDeals`, `readStageHistory`, `readDealLinks`, `readCsDeals` plus the Onboarding loader (`loadDelivery`), Customers loader (`loadCustomers`), forecast (`loadForecastView`) and Deals loader (`loadActivity`). All from the shared cache.
- Changes: none.

### 2.2 GTM overview (`/gtm`)

- Files: `src/app/(dashboard)/(gtm)/gtm/page.tsx`; `home-view.tsx`, `data-checks.tsx`, `zones-section.tsx` sit in `src/app/(dashboard)/`.
- Who: `sales` (`requireSection("sales")`).
- Shows: "Team activity" tiles for today, this week, this month or a custom Pacific date range (`?from=&to=`): calls attempted, connected, talk time, qualified opps, demos scheduled, demos held, deals closed, ACV closed, each against the previous period; calling leaderboard; email activity per rep and enterprise seller; team funnel against the Settings baselines; revenue against plan target; data checks (Aircall calls missing from HubSpot today, sellers with open deals and no logged emails); ACV zones (each rep's quarterly won ACV against their quarterly target).
- Data: `src/lib/home/load.ts` (`loadForecastView`, `loadFunnelBaselines`, `readStageHistory`, `readDeals`, `loadOwnerDirectory`, `loadDataChecks`, and cached RPCs `aircall_call_stats`, `email_stats`); `src/lib/data-checks.ts` (cached RPCs `emails_logged_since`, `aircall_call_stats`, `cachedAircallConnected`, `cachedHubSpotCallOwners`); `src/lib/zones/load.ts` (forecast deals, members, settings, sales plan).
- Changes: none.

### 2.3 Deals (`/deals`)

- Files: `(gtm)/deals/page.tsx`, `deals-screen.tsx`, `deal-activity.tsx`, `reconnect.tsx`, `timeline.tsx`, `actions.ts`, `thread-actions.ts`.
- Who: `sales`.
- Views (`?view=`): **Needs attention** (open deals with warnings, worst first, grouped by owner; rows expand to recent activity fetched from `/api/deals/[id]/activities`), **All deals** (filters: owner, stage, status, flags, Deal Source, CSV export), **Reconnect** (Closed Lost deals with a "Resurface after (days)" date). `?deal=ID` opens one deal: stage, value, owner, last touch, days in stage, next step, last-30-day counts and a timeline of activity and stage changes on the deal, its contacts and company (latest 200), with email threads grouped and summarisable.
- Data: list from `src/lib/activity/load.ts` (`readDeals`, `readStageHistory`, `readReconnects`, `readOverrides`, settings, cached RPC `deal_activity_summary` via `cachedRpcAll`), `cachedDealCompanies`, `readHubSpotOwners`. Single deal from `src/lib/activity/account.ts` `loadAccount(db, id)` with the session client: `hubspot_deals`, RPCs `deal_activities`, `deal_activity_summary`, `deal_activity_counts`, `hubspot_deal_stage_history`, `hubspot_associations`, `hubspot_contacts`, `hubspot_companies`.
- Changes: mark / unmark Pushed / inactive (`setPushed`), mark a lost deal reconnected (`markReconnected`), summarise an email thread with Claude (`summarizeThread`). The deal's owner (login email = HubSpot owner email) or an admin may change marks; the database enforces this (`can_override_deal`).

### 2.4 Pipeline (`/pipeline`)

- Files: `(gtm)/pipeline/page.tsx`, `forecast-chart.tsx`, `against-plan.tsx`, `open-deals.tsx`.
- Who: `sales`.
- Shows: this month's forecast (closed, expected, ceiling vs target) with a chart; "Against the plan" (each plan line's target, closed, short, and the customers/demos that would close the gap, plus the plan month by month); forecast by rep; open pipeline by stage with coverage; an open-deals table (filterable by Deal Source); pipeline health all-time (win rate after demo, average ACV single property vs group, median sales cycle).
- Data: `src/lib/forecast/load.ts` `loadForecastView` (`readDeals`, `readStageHistory`, `readOverrides`, `readTeam`, `cachedSetting("forecast")`, `cachedSetting("sales_targets")`), `src/lib/metrics/*`, `src/lib/targets/shortfall.ts`.
- Changes: none on this screen (Pushed / inactive is set on Deals).

### 2.5 Coaching (`/coaching`)

- Files: `(gtm)/coaching/page.tsx`; loader `src/lib/coaching/load.ts`.
- Who: `sales`. Reps see only their own feedback (matched by login email = Aircall user email); admins get a rep picker (`?rep=email`) and day links (`?day=YYYY-MM-DD`). RLS on `coaching_feedback` enforces the same.
- Shows: the day's feedback from Claude for that rep's answered outbound calls of a minute or more: summary, focus, strengths, quoted issues per call, factual errors against approved facts, talk share and longest monologue per call, linked deal.
- Data: `coaching_feedback` via the session client, `readDeals` for deal names. Produced by the coaching job (section 5.4).
- Changes: none.

### 2.6 Onboarding (`/onboarding`)

- Files: `onboarding/page.tsx`, `delivery-screen.tsx`, `actions.ts`; loaders `src/lib/delivery/load.ts`, `src/lib/delivery/project.ts`.
- Who: `delivery` (and `company` for the loader; admins have both). `loadDelivery` calls `requireSection("delivery", "company")`.
- Views: **Board** (onboarding deals by stage), **List** (sortable, filter by stage, owner, health, warnings, show finished), **Waiting** (won sales deals with no onboarding deal). `?project=ID` opens one project: stage, dates, health, latest update, links, the account details (property, what was bought, contacts, activity counts) and one timeline across the onboarding deal and the sales deal it came from.
- Data: `readOnboardingDeals`, `readDeals`, `readStages`, `readStageHistory`, `readDealLinks`, cached RPC `deal_activity_summary`; `hubspot_owners` (active) via the session client for the owner picker; project page via the session client (`hubspot_deals`, `deal_activities`, `hubspot_deal_stage_history`, `hubspot_associations`, `hubspot_contacts`, `hubspot_companies`).
- Changes: **Start onboarding** on a Waiting row (`startOnboardingAction`), which creates the onboarding deal in HubSpot.

### 2.7 Customer Success (`/customers`)

- Files: `customers/page.tsx`, `customers-screen.tsx`, `checklist.tsx`, `tickets.tsx`, `ticket-form.tsx`, `suggestions.tsx`, `actions.ts`; loaders `src/lib/customers/load.ts`, `page.ts`, `suggestions.ts`.
- Who: `customers` (loader: `requireSection("customers", "company")`). Suggested tickets are additionally restricted by RLS on `ticket_suggestions`.
- Views: **Customers** (every CS deal with its asks: review, testimonial, upsell status and date; quarterly checklist progress; open ticket count; warnings), **Suggested tickets** (pending Claude suggestions and "stuck" tickets whose HubSpot create got no answer), **Waiting** (onboarding deals in Handed to CS with no CS deal), **Checklist** (edit the quarterly task list). `?customer=ID` opens one customer: MRR, checklist for this quarter, tickets (open first, with a status picker), a New ticket form, suggestions for this customer, the account details and one timeline across the CS, onboarding and sales deals. `?company=ID` redirects to `/account?company=ID`.
- Data: `readCsDeals`, `readOnboardingDeals`, `readStages`, `readStageHistory`, `readDealLinks`, `readChecklistTasks`, `readChecklistDone`, `readTickets`, `readTicketStages`, `readTicketLinks` (shared cache); suggestions and the customer page via the session client (`ticket_suggestions`, `hubspot_associations`, `hubspot_deals`, `hubspot_contacts`, `hubspot_companies`, `hubspot_deal_stage_history`, `hubspot_tickets`, `hubspot_ticket_stages`, RPC `deal_activities`); `ownerOptions()` for ticket owners.
- Changes: tick / untick a checklist task (`setChecklistItem`); add, rename, remove, reorder tasks (`addChecklistTask`, `renameChecklistTask`, `removeChecklistTask`, `moveChecklistTask`); create a ticket from the form, an email on the timeline or a suggestion (`createTicket`); change a ticket's status (`setTicketStatus`); dismiss a suggestion (`dismissSuggestion`); settle a stuck ticket (`settleStuckSuggestion`); **Start Customer Success** on a Waiting row (`startCustomerSuccessAction`).

### 2.8 Account pages (`/account?company=ID`)

- Files: `account/page.tsx`, `account-details.tsx`; loader `src/lib/account/page.ts` with `lifecycle.ts` and `details.ts`.
- Who: any of `sales`, `delivery`, `customers` (`requireSection("sales", "delivery", "customers")`). Only deals in the viewer's own sections are shown (sales deals for GTM, onboarding deals for Onboarding, CS deals for Customer Success; admins all).
- Shows: the company, its property facts (PMS, property type, rooms), what was bought, contacts, every visible deal across the three pipelines with stage and owners (including Closed by), and one merged timeline for the newest deals.
- Data: session client: `hubspot_companies`, `hubspot_associations`, `hubspot_deals`, `hubspot_deal_stage_history`, `hubspot_contacts`, RPC `deal_activities`; plus `readStages`, `loadOwnerDirectory`, and `loadCustomers` when the viewer has Customer Success.
- Changes: none.

### 2.9 Search (`/search?q=`)

- Files: `search/page.tsx`; `src/lib/search/load.ts`, `build.ts`. The search box is in the top nav for anyone with GTM, Onboarding or Customer Success.
- Who: `sales`, `delivery` or `customers`.
- Shows: accounts (companies) whose name or domain matches, or that own a matching deal or contact, and deals with no company. An account appears only if it has at least one deal the viewer can see (admins see all); a deal only if its pipeline is in the viewer's sections. Up to 25 results.
- Data: session client, `ilike` on `hubspot_companies.name/domain`, `hubspot_deals.name`, `hubspot_contacts.first_name/last_name/email`, then `hubspot_associations` and `hubspot_deals`.
- Changes: none.

### 2.10 Logs (`/logs`)

- Files: `logs/page.tsx`, `logs-view.tsx`, `actions.ts`.
- Who: whoever the database function `can_view_logs()` allows (today one hard-coded email). Everyone else gets a 404. The account menu shows the link only to them.
- Shows: the latest 300 `app_logs` entries, the latest 60 `sync_runs`, the pg_cron scheduler's recent runs and pg_net responses (`debug_scheduler`), database size against the Supabase Free Plan's 500 MB and growth (`debug_usage`, `lib/usage.ts`), and chat question counts for the last day (`chat_usage`, counts only).
- Data: session client (RLS restricts the log tables to log viewers).
- Changes: "Write a test entry" (`writeTestEntry`).

### 2.11 Settings (`/settings`)

- Files: `settings/page.tsx`, `settings-form.tsx`, `person-forms.tsx`, `targets-panel.tsx`, `actions.ts`, `targets-actions.ts`.
- Who: everyone signed in can open it and read; only admins can change anything (`requireAdmin()` in every action, and admin-only RLS on the tables). People without GTM see only the Logins tab.
- Tabs:
  - **Team** (GTM): every HubSpot owner with role (rep, enterprise, leadership, onboarding, cs, excluded, removed), display name, ramp start month, Gmail logging check, and recent logged-email counts (`emails_logged_since`). Actions: `saveSettings` (scope `team`), `setTeamRemoved`.
  - **Targets** (GTM): the sales plan pasted from the financial model's Revenue sheet; preview, import, and choose sellers per line. Actions: `checkPlan`, `importPlan`, `setLineSellers`. Stored in `app_settings` key `sales_targets`.
  - **Forecast rules** (GTM): stage probabilities and typical days, timing chances, missing-amount fee, funnel baselines, rigor thresholds. Action: `saveSettings` (scope `rules`). Stored in `app_settings` keys `forecast`, `funnel_baselines`, `rigor`.
  - **Logins**: every profile with role and sections. Admins can add someone, set sections, change role, reset password, delete a login. Actions: `addPerson`, `setSections`, `setRole`, `resetPassword`, `deleteLogin`.
- Also shows when HubSpot and Aircall last synced (`lastSyncedAt`) and who last changed settings (`lastSettingsChange`).
- Data: `loadMembers`, `loadSettings`, `loadPlan`, `loadFunnelBaselines`, `loadRigorSettings` (shared cache); `hubspot_owners`, `emails_logged_since`, `app_settings`, `profiles` via the session client.

### 2.12 Chat assistant (every dashboard page)

- Files: `src/components/chat/chat-widget.tsx`; `src/app/api/chat/route.ts`, `api/chat/chats/route.ts`, `api/chat/chats/[id]/route.ts`; `src/lib/chat/engine.ts`, `prompt.ts`, `tools.ts`, `shape.ts`, `markdown.ts`.
- Who: anyone with at least one section (the layout hides it otherwise). Tools are filtered by section (`toolsFor(sections)`): `team_numbers`, `find_deals`, `deal_details`, `forecast`, `needs_attention`, `person_activity`, `data_checks` need `sales`; `delivery` needs `delivery`; `customers` needs `customers`; `company` needs `company`. `runTool` re-checks the section.
- Shows: a panel with chat history (own chats only, RLS), streaming answers. Read-only: it can't change anything.
- Data: the same loaders as the screens (shared cache), `loadAccount` with the session client, and the cached RPC `person_activity`. Conversation storage in `chat_conversations`, `chat_messages` via the session client.

### 2.13 Account menu, change password, no access

- Account menu (`src/components/account-menu.tsx`): name and email, Change password (`/change-password`), Logs (log viewers only, with database-usage share from RPC `db_usage_share`), Log out (`logOut` action).
- `/change-password` (`(auth)/change-password`): forced after an admin sets a starting password, or voluntary. Action `changePassword`.
- `/no-access`: for a login with no sections.
- Top nav (`src/components/top-nav.tsx`): section tabs, account search, the sync button (shows last sync time from `lastSyncedAt`, warns if older than 45 minutes; clicking POSTs to `/api/sync/hubspot` and `/api/sync/aircall`).

---

## 3. Server actions

"Session" means the write runs through `createClient()` from `src/lib/supabase/server.ts`
as the logged-in user, so RLS applies as a second check. "Secret key" means
`createAdminClient()`, so RLS is bypassed and the code check is the only check.

| Action | File | Auth check | Reads / writes | External calls | Cache |
|---|---|---|---|---|---|
| `logIn` | `src/app/(auth)/actions.ts` | none (public) | `supabase.auth.signInWithPassword`; reads `profiles` (role, sections) for the landing page | Supabase Auth | – |
| `changePassword` | same | `requireProfile` | Verifies current password with a throwaway `@supabase/supabase-js` client (`signInWithPassword`, then `signOut({scope:"local"})`); `auth.updateUser({ password, data: { must_change_password: false } })`; `auth.refreshSession()` | Supabase Auth | `refresh()` |
| `logOut` | same | session | `auth.signOut()` | Supabase Auth | – |
| `setPushed` | `(gtm)/deals/actions.ts` | `requireSection("sales")` | Session: insert / delete `deal_overrides` (RLS: owner or admin) | – | `updateTag(SETTINGS)` |
| `markReconnected` | same | `requireSection("sales")` | Session: reads `hubspot_deals`, `hubspot_deal_stage_history`; inserts `deal_reconnects` (RLS: owner or admin; trigger fills who/when) | – | `updateTag(SETTINGS)` |
| `summarizeThread` | `(gtm)/deals/thread-actions.ts` | `requireProfile` | Session: reads `hubspot_activities` (emails) by id | Anthropic Messages API (`claude-opus-5-5`, effort low, server-side fallback beta); result cached with `"use cache: remote"` up to 90 days | – |
| `startOnboardingAction` | `onboarding/actions.ts` → `lib/delivery/start.ts` | `requireSection("delivery")` | Secret key: reads `hubspot_deals`, `hubspot_owners`, `hubspot_stages`, `hubspot_associations`; upserts `hubspot_deals`, `hubspot_associations`, `hubspot_deal_stage_history` | HubSpot: read associations, batch read, create deal, associate deal↔deal/company/contact | `revalidateTag(SYNCED,{expire:0})`, `updateTag(SYNCED)` |
| `setChecklistItem` | `customers/actions.ts` | `requireSection("customers")` | Session: reads `hubspot_deals`, `cs_checklist_tasks`; insert / delete `cs_checklist_done` | – | `updateTag(SETTINGS)` |
| `addChecklistTask`, `renameChecklistTask`, `removeChecklistTask` (archives), `moveChecklistTask` | same | `requireSection("customers")` | Session: `cs_checklist_tasks` insert / update | – | `updateTag(SETTINGS)` |
| `setTicketStatus` | same | `requireSection("customers")` | Session: reads `hubspot_tickets`, `hubspot_associations`, `hubspot_deals`, `hubspot_ticket_stages`. Secret key: updates `hubspot_tickets` | HubSpot: PATCH ticket `hs_pipeline_stage`, batch read ticket | `updateTag(SYNCED)` |
| `createTicket` | same → `lib/customers/ticket-create.ts` | `requireSection("customers")` | Secret key: reads `hubspot_deals`, `hubspot_ticket_stages`, `hubspot_owners`, `hubspot_activities`, RPC `email_reaches_deal`; claims / updates `ticket_suggestions`; upserts `hubspot_tickets`, `hubspot_associations` | HubSpot: read deal associations, create ticket (never retried), associate ticket↔deal/company/contact/email, batch read | `updateTag(SYNCED)` |
| `dismissSuggestion` | same | `requireSection("customers")` | Secret key: update `ticket_suggestions` (pending → dismissed) | – | – |
| `settleStuckSuggestion` | same | `requireSection("customers")` | Secret key: read / update `ticket_suggestions`, upserts via `settleStuck` | HubSpot ticket search by subject (`findTickets`) | `updateTag(SYNCED)` |
| `startCustomerSuccessAction` | same → `lib/customers/start.ts` | `requireSection("customers")` | Secret key: as start onboarding, for the CS Pipeline | HubSpot: create deal, associate | `revalidateTag`, `updateTag(SYNCED)` |
| `addPerson` | `settings/actions.ts` | `requireAdmin` | Secret key: `auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { must_change_password: true } })`; update `profiles` (role, sections, names) | Supabase Auth admin API | `refresh()` |
| `setSections` | same | `requireAdmin` | Secret key: update `profiles.sections` (not for admins) | – | `refresh()` |
| `setRole` | same | `requireAdmin` (not yourself) | Secret key: update `profiles.role` | – | `refresh()` |
| `resetPassword` | same | `requireAdmin` (not yourself) | Secret key: `auth.admin.getUserById`, `auth.admin.updateUserById({ password, user_metadata: {..., must_change_password: true} })` | Supabase Auth admin API | `refresh()` |
| `deleteLogin` | same | `requireAdmin` (not yourself) | Secret key: `auth.admin.getUserById`, `auth.admin.deleteUser` (profile and chats cascade) | Supabase Auth admin API | `refresh()` |
| `setTeamRemoved` | same | `requireAdmin` | Session: read / update / insert `team_members`, read `hubspot_owners` (RLS admin-only write) | – | `updateTag(SETTINGS)` |
| `saveSettings` | same | `requireAdmin` | Session: reads `app_settings` (forecast, funnel_baselines, rigor) if one tab is saved; RPC `save_settings` (one transaction: settings + team) | – | `updateTag(SETTINGS)` |
| `checkPlan` | `settings/targets-actions.ts` | `requireAdmin` | Session: reads `app_settings.sales_targets`; parses the paste | – | `refresh()` |
| `importPlan`, `setLineSellers` | same | `requireAdmin` | Session: read / update `app_settings` row `sales_targets` | – | `updateTag(SETTINGS)` |
| `writeTestEntry` | `logs/actions.ts` | `requireProfile` + `canViewLogs` | Secret key insert into `app_logs` via `logEvent` | – | `refresh()` |

---

## 4. API routes

| Method and path | File | Auth | Reads / writes | External calls | Notes |
|---|---|---|---|---|---|
| `POST /api/sync/hubspot` | `src/app/api/sync/hubspot/route.ts` | `Authorization: Bearer <CRON_SECRET>` (constant-time compare) or a logged-in session | See 5.1. Session path first checks `sync_runs` (secret key) for a run started in the last 2 minutes | HubSpot | `maxDuration = 300`. Cron: returns 202 and runs in `after()`. Session (Refresh button): waits and returns the result; skipped if a run started < 2 minutes ago. |
| `POST /api/sync/aircall` | `src/app/api/sync/aircall/route.ts` | same | See 5.2 | Aircall | Same pattern via `syncRoute()` in `lib/sync/route-handler.ts`. |
| `POST /api/coaching/run` | `src/app/api/coaching/run/route.ts` | `CRON_SECRET` only | See 5.4. Optional body `{"day":"YYYY-MM-DD"}` reruns a day | Aircall transcripts, Anthropic Batch API | `maxDuration = 300`; 202 + `after()`. |
| `POST /api/tickets/suggest` | `src/app/api/tickets/suggest/route.ts` | `CRON_SECRET` only | See 5.3 | Anthropic, HubSpot (ticket search) | `maxDuration = 300`; 202 + `after()`. |
| `POST /api/webhooks/aircall` | `src/app/api/webhooks/aircall/route.ts` | `token` field in the JSON body must equal `AIRCALL_WEBHOOK_TOKEN` | Secret key: upsert one row in `aircall_calls` | – | Ignores non-call resources. No cache invalidation, no call matching (the next sync does it). |
| `POST /api/chat` | `src/app/api/chat/route.ts` | Session (`getClaims`), then `profiles` row with at least one section | Session: `profiles`, `chat_messages` (rate-limit counts: 30 per 10 minutes, 300 per day), `chat_conversations` insert / update, `chat_messages` insert (question and answer) | Anthropic Messages API (`claude-sonnet-5-5`, tool use, streaming, up to 6 tool rounds, 1,500 max tokens) | `maxDuration = 120`. Streams NDJSON events (`chat`, `status`, `text`, `done`, `error`). Errors logged to `app_logs` (source `chat`). |
| `GET /api/chat/chats` | `src/app/api/chat/chats/route.ts` | Session | Session: `chat_conversations` (own, newest 50) | – | `Cache-Control: no-store`. |
| `GET /api/chat/chats/[id]` | `src/app/api/chat/chats/[id]/route.ts` | Session | Session: one `chat_conversations` row and its `chat_messages` | – | RLS makes others' chats look missing. |
| `DELETE /api/chat/chats/[id]` | same | Session | Session: delete `chat_conversations` row (messages cascade) | – | 204 on success. |
| `GET /api/deals/[id]/activities` | `src/app/api/deals/[id]/activities/route.ts` | Session + `sales` section (checked from `profiles`) | Session: RPC `deal_activities` (25 rows); `loadOwnerDirectory` (shared cache) | – | Used by expandable rows in Deals → Needs attention. |
| `POST /api/logs` | `src/app/api/logs/route.ts` | Session (logged-out requests are ignored with 204) | Session: RPC `log_browser_error` (rate-limited in SQL: 20 per minute per person, one copy of a message per 10 minutes) | – | Body capped at 8 KB. Called by `lib/report-error.ts`. |
| `GET /api/auth/no-profile` | `src/app/api/auth/no-profile/route.ts` | Session | Session: RPC `is_member`; `auth.signOut({scope:"local"})` if not a member | Supabase Auth | Where `requireProfile()` sends a session with no profile row; redirects to `/login?removed=1`. |

---

## 5. Background jobs

All scheduled work is triggered by Supabase `pg_cron` jobs that call the app over HTTPS with
`pg_net` (`net.http_post`, 15-second timeout), sending `Authorization: Bearer <cron_secret>`.
The URL base and secret are read from Supabase Vault (`app_url`, `cron_secret`); the trigger
functions are in `supabase/functions.sql`. The app compares the header with `CRON_SECRET`
(`hasCronSecret` / `secretMatches` in `lib/sync/route-handler.ts`, constant-time), answers
`202 {"status":"started"}` immediately, and does the work inside `after()` from
`next/server`. On Vercel, `after()` keeps the function alive after the response (via
`waitUntil`) up to the route's `maxDuration` (300 seconds).

| Job | Schedule (pg_cron, UTC) | Route | Run lock |
|---|---|---|---|
| HubSpot sync | `*/15 * * * *` | `/api/sync/hubspot` | `sync_runs` source `hubspot` |
| Aircall sync | `2-59/15 * * * *` | `/api/sync/aircall` | `sync_runs` source `aircall` |
| Suggested tickets | `6-59/15 * * * *` | `/api/tickets/suggest` | `sync_runs` source `tickets` |
| Call coaching | `9-59/15 * * * *` | `/api/coaching/run` | `coaching_runs` row per day |

Database-only jobs (no app involvement; see 02-database.md): daily clean-up of `app_logs`
(30 days), chat (90 days), coaching (365 days), ticket suggestions (90 days), and the daily
usage snapshot.

**Run locking.** `beginRun()` (`lib/sync/db.ts`) calls RPC `begin_sync_run(source, trigger,
user)`, which first marks any run of that source still `running` after 10 minutes as
`failed` (the function was killed), then inserts a new `running` row; the partial unique index `sync_runs_one_running_idx` (one `running` row per
source) makes the insert a no-op if one is already running, and the function returns null, so the
job returns `skipped`. `finishRun()` writes `status` (`success`, `partial`, `failed`),
`finished_at`, `counts` and a one-line error.

**Failure logging.** `runAndLog()` in `lib/sync/route-handler.ts` writes `failed` and
`partial` runs, crashes, and calls with a wrong secret to `app_logs` (`source` = `sync:hubspot`
/ `sync:aircall`). The coaching and ticket routes log crashes with sources `coaching` and
`tickets`. `logEvent()` (`lib/logs.ts`) never throws, scrubs keys that look like secrets
(`authorization`, `cookie`, `token`, `secret`, `password`, `apikey`), truncates long values,
and falls back to `console.error`. All server errors also reach `app_logs` through
`src/instrumentation.ts`.

### 5.1 HubSpot sync (`src/lib/sync/hubspot-sync.ts`)

1. Skips if `HUBSPOT_ACCESS_TOKEN` is unset; takes the `hubspot` run lock.
2. Time budget: stops starting new work after 240 seconds (`DEFAULT_BUDGET_MS`) so it ends
   before the 300-second limit; the run is then `partial` and the next run resumes.
3. Full refresh each run: owners (`/crm/owners`, active and archived → `hubspot_owners`),
   deal pipelines and stages (`hubspot_stages`, deleting stages no longer in HubSpot), ticket
   pipelines and statuses (`hubspot_ticket_stages`, `is_closed` when `ticketState = CLOSED`).
4. Incremental objects in this order (companies and contacts first so others can link to
   them): `company`, `contact`, `deal`, `ticket`, `call`, `email`, `meeting`, `note`, `task`.
   For each: read the cursor from `sync_state (source='hubspot', object)`, then CRM search
   filtered by last-modified ≥ cursor, sorted ascending, 200 per page, with the properties in
   `PROPERTIES` (`lib/hubspot/mappers.ts`). The search restarts from the last modified time
   before HubSpot's 10,000-result cap. After each page the cursor is saved
   (`hubspotPageCursor`: the page's latest change, capped at 10 minutes before the run
   started); after a complete object the cursor is set to run start − 10 minutes
   (`HUBSPOT_OVERLAP_MS`).
5. Saving a page (`savePage`): upsert rows (500 at a time) into `hubspot_companies`,
   `hubspot_contacts`, `hubspot_deals`, `hubspot_tickets` or `hubspot_activities`
   (conflict on `type,id`). For deals, also batch-read `dealstage` history (50 per request)
   and replace each deal's rows in `hubspot_deal_stage_history` atomically with RPC
   `sync_replace_stage_history`. For companies, contacts and deals, merged records
   (`hs_merged_object_ids`) are absorbed with RPC `sync_absorb_merged` (archive the old ids,
   move their links to the survivor).
6. Associations per page, replaced atomically with RPC `sync_replace_links`
   (`hubspot_associations`): contact → company; deal → company, contact, deal; ticket → deal,
   company, contact; call/email/meeting/note/task → deal, contact, company.
7. If every object finished: mark deleted records `archived = true` (`markArchived`), using
   HubSpot's archived list, or for meetings (no archived list) and always for deals, by
   comparing every live HubSpot id with the copy.
8. If not failed: RPC `refresh_call_matches` (recomputes which deal each Aircall call belongs
   to and which HubSpot calls duplicate Aircall calls; a failure is logged as a warning).
9. `finishRun` with counts per object, `hubspot_requests`, `call_matches`, `archived`.

To force a full re-read of an object after adding a property, clear its `sync_state.cursor_at`.

### 5.2 Aircall sync (`src/lib/sync/aircall-sync.ts`)

1. Skips if `AIRCALL_API_ID` or `AIRCALL_API_TOKEN` is unset; takes the `aircall` lock;
   240-second budget.
2. Upserts all users (`/v1/users` → `aircall_users`).
3. Calls since the cursor (`sync_state` `aircall`/`call`; first run goes back 183 days),
   `/v1/calls?from=&order=asc&per_page=50`, upserted into `aircall_calls`. The cursor moves to
   the latest call start, but never later than 24 hours before the run (calls change after
   they start). Restarts before Aircall's 10,000-result cap.
4. If not failed: RPC `refresh_call_matches`; `finishRun`.

The webhook (`/api/webhooks/aircall`) upserts single calls between syncs.

### 5.3 Suggested tickets (`src/lib/customers/suggest.ts`, rules in `suggest-rules.ts`)

Every 15 minutes, under the `tickets` run lock, 200-second budget:

1. Marks rows stuck in `checking` for over 10 minutes as `failed` (retried later).
2. Settles up to 10 tickets left `creating` for over 5 minutes (`STUCK_MINUTES`): searches
   HubSpot for a ticket with that subject; found → `created`, not found → back to `pending`.
3. Reads up to 200 unchecked customer emails from the last 7 days with RPC
   `cs_customer_emails` (emails linked to CS Pipeline deals, their companies or contacts,
   excluding Dextr's own), plus CS deals and existing suggestions in the window.
4. For each email: unmatched (linked to more than one customer) → `unmatched`; continues a
   thread with a pending suggestion → `follow_up` (no Claude call); newsletter / automated /
   calendar → `not_ticket`; otherwise, up to 20 Claude checks per run, insert the row as
   `checking` first (unique on `email_id`, so no email is checked twice), ask Claude
   (`claude-opus-5-5`, effort low, JSON schema output, server-side fallback beta) with up to
   4 earlier thread emails from the last 30 days, and save `pending` (with subject,
   description, priority, reason), `not_ticket`, or `failed` (retried up to 3 attempts).
5. Nothing is written to HubSpot by the job; a person creates the ticket from the suggestion.
   Results are not cached, so new suggestions show on the next page view.

### 5.4 Call coaching (`src/lib/coaching/run.ts`, `prompt.ts`, `transcript.ts`)

Called every 15 minutes; most calls do nothing.

1. **Collect**: for each `coaching_runs` row `submitted`, retrieve the Anthropic message
   batch; when `ended`, read results, parse each rep's JSON feedback (`readFeedback`), update
   `coaching_feedback` (feedback or error, plus token `usage`), and mark the run `done` with
   total usage. Runs stuck `preparing` for over 10 minutes are marked `failed`.
2. **Prepare**: on a Pacific weekday from 18:00 (`RUN_FROM_HOUR`), if the day isn't claimed
   (`coaching_runs` insert; a `failed` day is retried; a forced `day` reruns a `done` one):
   read the day's answered outbound `aircall_calls` with talk ≥ 60 s, up to 40 per rep, fetch
   each transcript (`GET /v1/calls/{id}/transcription`), compute talk share and longest
   monologue, link calls to deals (`aircall_call_matches`, `hubspot_associations`), include
   the rep's previous focus (last 30 days), upsert placeholder `coaching_feedback` rows, and
   submit one Messages Batch request per rep (`claude-opus-5-5`, effort high, JSON schema,
   cached system prompt). Status becomes `submitted` with the `batch_id`.
3. Reps are keyed by Aircall user email, which must equal their dashboard login email.

### 5.5 Other background behaviour

- `after()` is used only in the three cron routes (`syncRoute`, coaching, tickets).
- The daily database clean-ups and usage snapshot run entirely in Postgres.
- There is no queue; overlapping work is prevented by the run locks above.

---

## 6. Business-logic modules

Almost all rules are pure functions with unit tests, separate from the loaders that read
data. Dates are US Pacific (`src/lib/time/pacific.ts`, `America/Los_Angeles`): day, week
(Sunday to Saturday) and month boundaries are Pacific midnight. MRR is a deal's Amount (the
monthly fee); ACV is Amount × 12.

| Module | Key rules |
|---|---|
| `src/lib/forecast/engine.ts`, `load.ts` | The monthly forecast, matching the GTM Status sheet (answer key fixture `__fixtures__/gtm-status-oct-2026.json`). Sales Pipeline stage ids map to keys in `HUBSPOT_STAGE_KEYS` (`4231457510` Qualified Opp, `appointmentscheduled` Demo Scheduled, `qualifiedtobuy` Demo Held, `presentationscheduled` Negotiations, `contractsent` Contract Sent, `closedwon`, `closedlost`). Closed Lost deals are skipped. A deal with no Amount counts at `missingAmountMonthly` ($300 a month by default) and is flagged. Only Demo Scheduled onwards count in Expected and Ceiling. Timing status, in order: pushed / inactive (set by hand), early (Qualified Opp, Demo Scheduled), past pace / stalled (days in stage > typical days / > 2×), on pace, first week next month, later next month. Expected = ACV × stage probability × timing chance; Ceiling = full ACV unless pushed. Closed Won counts at full ACV in the month it last entered Closed Won. Default probabilities: 0.1, 0.2, 0.4, 0.6, 0.9. Upsells (Deal type `existingbusiness`) are excluded. Settings come from `app_settings.forecast`; targets come from the sales plan. Ramp months come from each person's ramp start month. |
| `src/lib/targets/plan.ts`, `shortfall.ts` | The sales plan: per-line monthly new-ARR targets parsed from a paste of the financial model's seller table, each line matched to HubSpot owners (none = unhired seat; a seller may be on one line only; sellers set by hand survive re-import). Short = target − closed won ("closed is the fact"; expected and ceiling never reduce it). What closes the gap: customers at the line's average ARR, and demos at the line's demo-to-close rate (the sellers' own, from deals that first reached Demo Held 30–180 days ago, once they have enough, otherwise the model's). |
| `src/lib/zones/engine.ts`, `config.ts` | ACV zones: each rep's won ACV for the calendar quarter against the sum of their monthly plan targets in that quarter (partial for mid-quarter starts). Zones start at 25%, 50%, 75% attainment (Beginner, Rising, Achiever, Champion). |
| `src/lib/metrics/stage-entries.ts` | Funnel counts for GTM overview: a deal counts once per stage, the first time it reaches it, credited to the deal owner. Skipped stages count as entered when the deal jumped. A stage left within 5 minutes was only passed through and doesn't count. Path: Qualified Opp → Demo Scheduled → Demo Held → Negotiations → Contract Sent → Closed Won. |
| `src/lib/metrics/pipeline-health.ts` | All-time win rate after Demo Held (won ÷ won + lost), average ACV for single property (≤ $300 a month) vs group, median days from first Demo Held to last Closed Won. Won deals with no Amount are left out of averages. |
| `src/lib/activity/rigor.ts`, `attention.ts`, `reconnect.ts`, `threads.ts`, `text.ts`, `load.ts`, `account.ts` | Deal flags: no recent touch (amber / orange / red at 3 / 7 / 10 days by default), no follow-up within 24 hours after the demo, stuck (> 7 days in stage), past due (> 30 days after Demo Held), no amount. A touch is a call, email or meeting on the deal, its contacts or its company; notes don't count. Needs attention ranks open deals by weighted warnings, grouped by owner; pushed deals are excused from timing warnings. Reconnect: a Closed Lost deal with "Resurface after (days)" resurfaces that many Pacific days after the loss and stays in Needs attention for 7 days unless marked reconnected. Email threads are grouped by subject without Re:/Fwd:, each email keeps only its own text, and newsletters, automated mail and calendar notices are listed separately. Thresholds come from `app_settings.rigor`. |
| `src/lib/home/build.ts`, `load.ts` | GTM overview numbers per period with previous-period comparison; calls come from Aircall only (`aircall_call_stats`: outbound, connected = answered, talk time from answered to ended); email stats from `email_stats` (sent outside Dextr, people, replies, accepted invites). |
| `src/lib/data-checks.ts` | Calls in Aircall but not in HubSpot today, per rep (count comparison per Pacific day); sellers with open deals and no logged emails outside Dextr in the last 3 working days (skipped for people whose Gmail logging box is unticked on Settings → Team). |
| `src/lib/delivery/build.ts`, `onboarding-deal.ts`, `start.ts`, `project.ts` | A project is a deal in the Onboarding Pipeline (`2643252954`), linked to its won sales deal directly (deal↔deal) or through a shared company. Warnings: no delivery owner, past target date, off track (Health), quiet over 7 days, not linked to a sales deal. Waiting: won sales deals with no onboarding deal. Start onboarding creates "<Company> – Onboarding" at the pipeline's first open stage, owner = delivery owner, no Amount, linked to the won deal, company and contacts, refusing if one already exists in the copy or in HubSpot. Go-live stage id `4494421693`. |
| `src/lib/customers/build.ts`, `checklist.ts`, `tickets.ts`, `cs-deal.ts`, `start.ts`, `suggest-rules.ts`, `suggestions.ts`, `ticket-create.ts`, `page.ts`, `load.ts` | A customer is a deal in the CS Pipeline (`2660655830`; At risk `4520909504`, Churned `4520909509`), linked to its onboarding deal directly or by company. Asks (review, testimonial, upsell) have status Not yet / Asked / Done / Declined and an asked-on date; an ask waiting over 14 days needs a follow-up. Warnings: at risk, no owner, follow-up. Waiting: onboarding deals in Handed to CS (`4498607814`) with no CS deal. Quarterly checklist: quarters start on the Pacific date the CS deal was created, every 3 months; each quarter starts empty. Tickets are HubSpot tickets in the Support Pipeline (`0`) linked to the CS deal; days open until closed. Ticket creation claims the email's `ticket_suggestions` row as `creating` so two people can't make two tickets; HubSpot creates are never retried and a lost answer is settled later by searching HubSpot. |
| `src/lib/company/build.ts`, `load.ts` | Home: Live MRR, contracted-not-live, net new MRR (new business won + expansion − churned MRR), lifecycle counts and hand-off gaps, combined attention list. |
| `src/lib/account/lifecycle.ts`, `details.ts`, `page.ts` | Account page: deals on one company across Sales, Onboarding and CS, filtered by the viewer's sections; property facts (PMS, type, rooms), purchase (Dextr Products, Amount, contract duration), Closed by, activity counts; one merged timeline. |
| `src/lib/search/build.ts`, `load.ts` | Search results and their access rules (section 2.9). |
| `src/lib/coaching/*` | Who is reviewed and when (section 5.4); `prompt.ts` holds the approved facts reps are checked against, the JSON schema and the request builder; `transcript.ts` computes talk share and longest monologue exactly. |
| `src/lib/chat/*` | `engine.ts`: tool-use loop with streaming and a round limit; `prompt.ts`: rules and per-request context (who, sections, now, last sync, page); `tools.ts`: tool definitions and their section gating; `shape.ts`: trims loader output for the model. |
| `src/lib/deal-filters.ts` | Deals screen views, filters, sort and CSV. |
| `src/lib/owners.ts` | One display name per HubSpot owner (Settings → Team name wins over HubSpot's); `ownerOptions()` for pickers. |
| `src/lib/settings.ts`, `settings-form.ts`, `settings-load.ts` | Funnel baseline and rigor defaults; parsing and validating the Settings form; reading settings from the cache merged over defaults. |
| `src/lib/access.ts`, `auth.ts`, `routes.ts`, `password.ts`, `safe-next.ts` | Sections and landing pages; profile / section / admin checks; public and API paths; password rules (min 10 characters) and the starting-password generator; safe post-login redirects. |
| `src/lib/usage.ts`, `logs.ts`, `error-text.ts`, `report-error.ts` | Database usage meter for Logs (warn at 70%, alarm at 90% of 500 MB); logging; one-line error text; browser error reporting. |
| `src/lib/hubspot/*`, `src/lib/aircall/*` | API clients, record mappers and deep links (04 covers them). |

---

## 7. Every place the code touches Supabase

Found with `grep` for imports of `@/lib/supabase/*` and `@supabase/*`, and for `.from(`,
`.rpc(` and `.auth.` calls under `src/`. There is no browser client: every call below runs on
the server.

Client kinds:

- **Session** = `createClient()` in `src/lib/supabase/server.ts` (`@supabase/ssr`
  `createServerClient`, publishable key, the user's cookies). RLS applies. Wrapped in
  `React.cache`, one per request.
- **Secret** = `createAdminClient()` in `src/lib/supabase/admin.ts` (`@supabase/supabase-js`
  `createClient` with `SUPABASE_SECRET_KEY`, no session persistence). RLS bypassed.
- **Proxy** = a separate `createServerClient` in `src/proxy.ts` on request cookies.
- **Throwaway** = a plain `@supabase/supabase-js` client with the publishable key, used only
  to verify a current password.

Functions that take a `SupabaseClient` parameter use whatever the caller passes; the caller
is noted.

### 7.1 Client factories and helpers

| File | Client | Purpose |
|---|---|---|
| `src/lib/supabase/server.ts` | Session | Factory. Calls `connection()` first (Cache Components). |
| `src/lib/supabase/admin.ts` | Secret | Factory. Throws if `SUPABASE_SECRET_KEY` is missing. |
| `src/lib/env.ts` | – | Reads `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. |
| `src/lib/read-all.ts` | Parameter | `readAll()`: pages any table 1,000 rows at a time. Used by `cached.ts` (secret). |
| `src/lib/data/cached.ts` | Secret | All shared-cache reads: `cachedRows` (any table), `cachedRpc` / `cachedRpcValue` / `cachedRpcAll` (any function), `app_settings`, `aircall_calls`, `hubspot_activities`, `hubspot_associations`, `hubspot_companies`. |
| `src/lib/data/base.ts` | via `cached.ts` (secret) | Table readers: `hubspot_deals` (three pipelines), `hubspot_stages`, `hubspot_deal_stage_history`, `deal_overrides`, `deal_reconnects`, `team_members`, `hubspot_owners`, `hubspot_associations`, `hubspot_tickets`, `hubspot_ticket_stages`, `cs_checklist_tasks`, `cs_checklist_done`. Each checks `requireMember()` first. |

### 7.2 Auth and access

| File | Client | Calls |
|---|---|---|
| `src/proxy.ts` | Proxy | `auth.getClaims()` (refreshes session cookies). |
| `src/lib/auth.ts` | Session | `auth.getClaims()`; `profiles` select (`requireProfile`); `mustChangePassword` reads `user_metadata`. |
| `src/app/(auth)/actions.ts` | Session + Throwaway | `auth.signInWithPassword`, `profiles` select, `auth.updateUser`, `auth.refreshSession`, `auth.signOut`; throwaway `signInWithPassword` / `signOut`. |
| `src/app/api/auth/no-profile/route.ts` | Session | `auth.getClaims`, RPC `is_member`, `auth.signOut({scope:"local"})`. |
| `src/app/(dashboard)/settings/actions.ts` | Secret + Session | Secret: `auth.admin.createUser`, `getUserById`, `updateUserById`, `deleteUser`; `profiles` update. Session: `team_members`, `hubspot_owners`, `app_settings`, RPC `save_settings`. |
| `src/lib/logs.ts` | Session + Secret | Session: RPC `can_view_logs`. Secret: `app_logs` insert (`logEvent`). |

### 7.3 Screens and loaders (reads)

| File | Client | Tables / RPCs |
|---|---|---|
| `src/lib/company/load.ts`, `home/load.ts`, `forecast/load.ts`, `activity/load.ts`, `delivery/load.ts`, `customers/load.ts`, `zones/load.ts`, `data-checks.ts`, `owners.ts`, `settings-load.ts` (`loadFunnelBaselines`, `loadRigorSettings`) | Secret, through the cache | `base.ts` readers; RPCs `aircall_call_stats`, `email_stats`, `emails_logged_since`, `deal_activity_summary` (paged); `app_settings` keys `forecast`, `sales_targets`, `funnel_baselines`, `rigor`. |
| `src/lib/sync/status.ts` | Secret, through the cache | `sync_runs` (last finished). Checks `requireMember()`. |
| `src/lib/settings-load.ts` (`lastSettingsChange`) | Parameter (Session, from Settings page) | `app_settings`, `profiles`. |
| `src/app/(dashboard)/(gtm)/deals/page.tsx` → `src/lib/activity/account.ts` | Session | `hubspot_deals`, RPCs `deal_activities`, `deal_activity_summary`, `deal_activity_counts`, `hubspot_deal_stage_history`, `hubspot_associations`, `hubspot_contacts`, `hubspot_companies`. |
| `src/app/(dashboard)/onboarding/page.tsx` → `src/lib/delivery/project.ts` | Session | Page: `hubspot_owners`. Project: `hubspot_deals`, RPC `deal_activities`, `hubspot_deal_stage_history`, `hubspot_associations`, `hubspot_contacts`, `hubspot_companies`. |
| `src/app/(dashboard)/customers/page.tsx` → `src/lib/customers/page.ts`, `suggestions.ts` | Session | `hubspot_associations`, `hubspot_deals`, `hubspot_contacts`, `hubspot_companies`, `hubspot_deal_stage_history`, `hubspot_tickets`, `hubspot_ticket_stages`, RPC `deal_activities`; `ticket_suggestions`. |
| `src/app/(dashboard)/account/page.tsx` → `src/lib/account/page.ts` | Session | `hubspot_companies`, `hubspot_associations`, `hubspot_deals`, `hubspot_deal_stage_history`, `hubspot_contacts`, RPC `deal_activities`. |
| `src/app/(dashboard)/search/page.tsx` → `src/lib/search/load.ts` | Session | `hubspot_companies`, `hubspot_deals`, `hubspot_contacts`, `hubspot_associations` (`ilike`). |
| `src/lib/coaching/load.ts` | Session | `coaching_feedback`. |
| `src/app/(dashboard)/settings/page.tsx` | Session | `hubspot_owners`, RPC `emails_logged_since`, `profiles`. |
| `src/app/(dashboard)/logs/page.tsx` | Session | `app_logs`, `sync_runs`, RPCs `debug_scheduler`, `debug_usage`, `chat_usage`. |
| `src/components/top-nav.tsx` | Session | RPC `db_usage_share` (log viewers only). |
| `src/lib/chat/tools.ts` | Session (passed in) + cache | `loadAccount(ctx.db, …)`; cached RPC `person_activity`; all other tools use the cached loaders. |

### 7.4 Writes from people (server actions)

| File | Client | Tables / RPCs written |
|---|---|---|
| `src/app/(dashboard)/(gtm)/deals/actions.ts` | Session | `deal_overrides` insert / delete; `deal_reconnects` insert (reads `hubspot_deals`, `hubspot_deal_stage_history`). |
| `src/app/(dashboard)/(gtm)/deals/thread-actions.ts` | Session | Reads `hubspot_activities` only. |
| `src/app/(dashboard)/customers/actions.ts` | Session + Secret | Session: `cs_checklist_done`, `cs_checklist_tasks`; ticket reads. Secret: `hubspot_tickets` update, `ticket_suggestions` update. |
| `src/lib/customers/ticket-create.ts` | Secret | `ticket_suggestions` (claim / release / settle), `hubspot_tickets` upsert, `hubspot_associations` upsert; reads `hubspot_deals`, `hubspot_ticket_stages`, `hubspot_owners`, `hubspot_activities`, RPC `email_reaches_deal`. |
| `src/lib/delivery/start.ts`, `src/lib/customers/start.ts` | Secret | `hubspot_deals`, `hubspot_associations`, `hubspot_deal_stage_history` upserts; reads `hubspot_owners`, `hubspot_stages`. |
| `src/app/(dashboard)/settings/targets-actions.ts` | Session | `app_settings` row `sales_targets` update. |
| `src/app/(dashboard)/settings/actions.ts` | see 7.2 | |

### 7.5 API routes

| File | Client | Tables / RPCs |
|---|---|---|
| `src/app/api/chat/route.ts` | Session | `auth.getClaims`, `profiles`, `chat_conversations`, `chat_messages`; `lastSyncedAt` (cache). |
| `src/app/api/chat/chats/route.ts`, `chats/[id]/route.ts` | Session | `chat_conversations`, `chat_messages`. |
| `src/app/api/deals/[id]/activities/route.ts` | Session | `profiles`, RPC `deal_activities`. |
| `src/app/api/logs/route.ts` | Session | RPC `log_browser_error`. |
| `src/app/api/webhooks/aircall/route.ts` | Secret | `aircall_calls` upsert. |
| `src/lib/sync/route-handler.ts` (both sync routes) | Session + Secret | Session: `auth.getClaims`. Secret: `sync_runs` recent-run check. |

### 7.6 Background jobs

| File | Client | Tables / RPCs |
|---|---|---|
| `src/lib/sync/db.ts` | Parameter (Secret) | `sync_state` read / upsert, any table upsert (`upsert()`), `sync_runs` update, RPCs `begin_sync_run`, `refresh_call_matches`. |
| `src/lib/sync/hubspot-sync.ts` | Secret | `hubspot_owners`, `hubspot_stages` (upsert + delete), `hubspot_ticket_stages` (upsert + delete), `hubspot_companies`, `hubspot_contacts`, `hubspot_deals`, `hubspot_tickets`, `hubspot_activities` (upsert, archive update, id scan); RPCs `sync_replace_stage_history`, `sync_replace_links`, `sync_absorb_merged`. |
| `src/lib/sync/aircall-sync.ts` | Secret | `aircall_users`, `aircall_calls` upsert. |
| `src/lib/customers/suggest.ts` | Secret | `ticket_suggestions` (insert-once upsert, updates), `hubspot_deals`, RPC `cs_customer_emails`; `sync_runs` via `beginRun`. |
| `src/lib/coaching/run.ts` | Secret | `coaching_runs`, `coaching_feedback` (upsert, update, delete), `aircall_calls`, `aircall_call_matches`, `hubspot_associations`. |

### 7.7 Tests that mock Supabase

`src/lib/sync/route-handler.test.ts`, `src/lib/logs.test.ts` and `src/lib/sync/cursor.test.ts`
mock the client modules; `src/lib/data/base.test.ts` covers `must()`. No test talks to a real
database.

### 7.8 What depends on RLS today

Reads and writes through the **session** client rely on RLS as the enforcing layer, with the
code checks in front of them. If the replacement database has no RLS, these need explicit
checks in code: chat ownership (`chat_*`), coaching (own rows unless admin), Pushed / inactive
and reconnect (owner or admin, `can_override_deal`), checklist (Customer Success), ticket
suggestions (Customer Success), Logs (`can_view_logs`), admin-only writes to `app_settings`
and `team_members`, and section-based reads of the HubSpot copy on account, deal, project,
customer and search pages. The **secret** client paths already depend only on the code
checks. 02-database.md lists the policies.

---

## 8. Auth flow

| Step | What happens | Where |
|---|---|---|
| Accounts | No sign-up. Supabase Auth email + password with "Allow new users to sign up" off and minimum length 10. A trigger on `auth.users` creates a `profiles` row (`role` = admin for three bootstrap emails in `bootstrap_admin_emails()`, else member) and keeps the email in step. | 02-database.md |
| Add a person | Admin, Settings → Logins: `addPerson` → `auth.admin.createUser` with `email_confirm: true` and `user_metadata.must_change_password = true`, then `profiles` update with role, sections and names. The admin shares the starting password privately; no email is sent. | `settings/actions.ts` |
| Log in | `/login` form → `logIn` → `auth.signInWithPassword` sets the session cookies (`@supabase/ssr`). Same error for unknown email or wrong password; 429 shows "too many attempts". Redirect to `/change-password` if `must_change_password`, else to `next` (only same-site paths, `safeNext`) or the person's landing page (`landingPath(sectionsFor(profile))`: Home for admins, then GTM, Onboarding, Customer Success, else `/no-access`). | `(auth)/actions.ts`, `lib/safe-next.ts`, `lib/access.ts` |
| Session | Cookies managed by `@supabase/ssr`. The proxy calls `auth.getClaims()` on every request, which validates the JWT and refreshes it when expired, writing new cookies (also onto redirects). Server code reads the user with `getClaims()` (`sub`, `user_metadata`). | `src/proxy.ts`, `lib/supabase/server.ts` |
| First-login password change | Proxy forces `/change-password` while `must_change_password` is true. `changePassword` checks the current password with a throwaway client, then `auth.updateUser({ password, data: { must_change_password: false } })` and `auth.refreshSession()` so the new token no longer carries the flag. | `(auth)/actions.ts`, `routes.ts` |
| Profile required | `requireProfile()` (cached per request) reads `profiles` for `sub`. No session → `/login`. No profile (login deleted while the cookie was valid) → `/api/auth/no-profile`, which signs out locally if `is_member()` is false. | `lib/auth.ts` |
| Roles and sections | `role` is `admin` or `member`. `sectionsFor()`: admins get all four sections; members get the ticked ones from `profiles.sections` (`sales`, `delivery`, `customers`; `company` is admin-only). `requireSection(...)` and `requireAdmin()` gate pages, loaders and actions. The database has `is_admin`, `is_member`, `has_section`, `has_any_section` for RLS. | `lib/access.ts`, `lib/auth.ts` |
| Admin user management | `setSections`, `setRole` (not yourself), `resetPassword` (sets a new starting password and re-sets `must_change_password`, preserving other metadata; not yourself), `deleteLogin` (`auth.admin.deleteUser`; profile and chats cascade; not yourself). All use the secret key after `requireAdmin()`. | `settings/actions.ts` |
| Log out | `logOut` → `auth.signOut()` → `/login`. | `(auth)/actions.ts` |
| Logs viewer | Separate from roles: `can_view_logs()` in SQL checks the JWT email against a hard-coded list. | `supabase/functions.sql`, `lib/logs.ts` |
| Machine callers | Cron routes: `CRON_SECRET` bearer. Aircall webhook: body token = `AIRCALL_WEBHOOK_TOKEN`. | `lib/sync/route-handler.ts`, `api/webhooks/aircall` |

Supabase Auth features used: email/password sign-in, `getClaims` (JWT verification),
`updateUser` (password + user metadata), `refreshSession`, `signOut` (global and local
scope), and the admin API (`createUser`, `getUserById`, `updateUserById`, `deleteUser`).
Not used: OAuth, magic links, email sending, MFA.

---

## 9. Tests

- Runner: Vitest 5 (`vitest.config.mts`). `@` aliases to `src`; `server-only` is aliased to
  a no-op stub (`src/test/server-only-stub.ts`) so server modules' pure helpers can be
  imported. Tests match `src/**/*.test.ts` and `src/**/*.test.tsx`.
- Coverage: 47 test files, all unit tests of pure logic, no database or network. Covered:
  access and sections, forecast engine (against the GTM Status sheet fixture), targets and
  shortfall, zones, stage entries and pipeline health, deal rigor / attention / reconnect /
  threads / text, GTM overview build, company build, delivery and customers build, checklist,
  tickets, CS and onboarding deal rules, suggested-ticket rules, coaching (prompt / feedback
  parsing / transcript stats / due day), chat engine, tools, shape and markdown, search
  access rules, account lifecycle and details, deal filters, HubSpot client (pacing,
  retries, search restart) and mappers, Aircall client, sync cursors, sync route-handler
  secret check, run text, logs scrubbing, usage, password rules, safe redirects, Pacific time,
  formatting, settings form parsing, pagination, linked text.
- Not covered: pages, server actions, route handlers end to end, SQL functions and RLS, and
  the syncs against real APIs.
- Commands: `npm test` (`vitest run`); `npm run check` runs `next typegen && tsc --noEmit`,
  `eslint`, the tests and `next build`.
