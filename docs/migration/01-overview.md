# 1. What the dashboard is and how it fits together

Dextr's company dashboard is one web app for everyone who works with a customer: sales
(GTM), onboarding (the FDEs who build and launch the agent), and Customer Success. HubSpot
is the source of truth for deals, contacts, companies, tickets and emails. The dashboard
keeps its own copy of HubSpot and Aircall data, synced every 15 minutes, and adds the
numbers, rules and workflows HubSpot doesn't have: the forecast, targets and shortfall,
zones, call coaching, the onboarding board, the Customer Success checklist, and tickets with
Claude-suggested tickets. A few actions write back to HubSpot (listed below). Everything else
the dashboard stores is its own: logins, settings, sales targets, overrides, checklists,
coaching feedback, suggestions and logs.

Live at `https://dextr-gtm-dashboard.vercel.app`. Code: the `dextr-gtm-dashboard`
repository (private), deployed to Vercel on every push to `main`.

## Contents

- [The stack](#the-stack)
- [How data flows](#how-data-flows)
- [Sections and who sees them](#sections-and-who-sees-them)
- [What has been built](#what-has-been-built)
- [What the dashboard writes to HubSpot](#what-the-dashboard-writes-to-hubspot)
- [Rules every part follows](#rules-every-part-follows)
- [Decisions that override the original spec](#decisions-that-override-the-original-spec)

## The stack

| Layer | Today | Notes |
|---|---|---|
| Web app | Next.js 16.4 (App Router, React 19, `cacheComponents`), TypeScript, Node 24 | Server components, server actions, route handlers. See [03-application.md](03-application.md). |
| Hosting | Vercel (production deploys from `main`) | Free plan at the start, which is why the 15-minute schedule runs in Supabase, not Vercel cron. See [04-integrations-and-hosting.md](04-integrations-and-hosting.md). |
| Database | Supabase Postgres | ~30 migrations plus `supabase/functions.sql`. Row Level Security on every table. See [02-database.md](02-database.md). |
| Logins | Supabase Auth, email and password | No sign-up and no emails: an admin creates each login with a starting password; the person sets their own at first login. |
| Scheduler | Supabase `pg_cron` + `pg_net` | Calls the app's `/api/...` routes over HTTPS with a shared secret (`CRON_SECRET`). |
| Cache | Next.js `"use cache: remote"` on Vercel | Synced data and settings are cached and invalidated by tag (`SYNCED`, `SETTINGS`). |
| AI | Anthropic Claude: Opus 5.5 for email-thread summaries, suggested tickets and daily call coaching (Batch API); Sonnet 5.5 for the chat assistant | Details in [04-integrations-and-hosting.md](04-integrations-and-hosting.md#13-anthropic-claude). |
| Sources | HubSpot (private app token), Aircall (API key) | HubSpot portal 246825678. |
| Tests | Vitest unit tests for every business rule (~570 tests) | `npm run check` runs typecheck, lint, tests and a production build. |

## How data flows

```mermaid
flowchart LR
  subgraph External
    HS[HubSpot]
    AC[Aircall]
    CL[Anthropic Claude]
  end
  subgraph Supabase
    CRON[pg_cron + pg_net]
    DB[(Postgres<br/>synced copy + app data)]
    AUTH[Supabase Auth]
  end
  subgraph Vercel
    API[/api routes:<br/>sync, suggest, coaching/]
    APP[Next.js screens<br/>+ server actions]
    CACHE[(Next.js cache)]
  end
  CRON -- every 15 min, CRON_SECRET --> API
  API -- read --> HS
  API -- read --> AC
  API -- write rows --> DB
  API -- prompts --> CL
  APP -- read via cache --> CACHE --> DB
  APP -- login/session --> AUTH
  APP -- user writes, RLS --> DB
  APP -- a few writes --> HS
  APP -- summaries, chat --> CL
  Users((Team)) --> APP
```

1. **Sync in.** Every 15 minutes `pg_cron` POSTs to `/api/sync/hubspot` and
   `/api/sync/aircall`. The route answers 202 at once and syncs in the background: owners,
   pipelines and stages, deals (with stage history), contacts, companies, tickets,
   activities (calls, emails, meetings, notes, tasks) and every association between them.
   Runs are recorded in `sync_runs`; a unique "running" index stops two runs overlapping.
   "Refresh now" in the app triggers the same sync.
2. **Jobs.** On their own schedules `pg_cron` also calls the ticket-suggestion job (Claude
   reads new customer emails and proposes tickets) and the coaching job (weekday evenings,
   Claude Batch API turns each rep's call transcripts into daily feedback). Cleanup jobs trim
   old logs and suggestions.
3. **Read.** Screens read the synced copy and the app's own tables, almost always through a
   cached loader, and work out the numbers in pure TypeScript modules (forecast, zones,
   targets, funnel, rigor, customers, delivery).
4. **Write.** Users change the dashboard's own data through server actions (settings,
   targets, checklists, overrides) and a few things in HubSpot (next section). After a write
   the cache tag is invalidated so screens update at once.

## Sections and who sees them

Logins are `admin` or `member`. A member sees only the sections ticked for them in
Settings → Logins; admins see everything and change Settings. The database enforces the same
split with Row Level Security (`has_section` / `has_any_section` helpers).

| Section (id) | Route | For | Main screens |
|---|---|---|---|
| Home (`company`) | `/` | Admins (leadership) | Company overview: Live MRR, contracted not live, net new MRR, forecast vs plan target and how far short, lifecycle strip, handoff gaps, needs attention across teams. |
| GTM (`sales`) | `/gtm`, `/deals`, `/pipeline`, `/coaching` | Sales | Overview (calling leaderboard, funnel, revenue vs plan, ACV zones), Deals (needs attention, rigor flags, account timeline), Pipeline (forecast, against the plan, open deals, pipeline health), Coaching (daily call feedback). |
| Onboarding (`delivery`) | `/onboarding` | FDEs | Board by stage, list, waiting won deals with **Start onboarding** (creates the onboarding deal in HubSpot). |
| Customer Success (`customers`) | `/customers` | CS | Customers with asks (review, testimonial, upsell), quarterly checklist, tickets, **Suggested tickets**, **Waiting** onboarding deals with **Start Customer Success** (creates the CS deal in HubSpot). |
| Account | `/search`, `/account` | Anyone, filtered by section | One page per company with a merged timeline across its sales, onboarding and CS deals. |
| Settings | `/settings` | Everyone views, admins change | Team (roles, ramp start, email check), Targets (the sales plan), Forecast rules, Logins. |
| Logs | `/logs` | Log viewers (a hard-coded email list, not every admin) | Sync runs, scheduler replies, app errors, database size, Claude usage. |
| Chat | everywhere | Everyone, limited to their sections | Claude assistant with tools over the dashboard's data. |

## What has been built

Built from 16 Oct to early Dec 2026, in this order (git history has the detail):

| When | What |
|---|---|
| Oct 16 | Skeleton and login; HubSpot sync with Refresh now; Aircall sync; forecast engine tested against the GTM Status sheet; Home, Deals, Pipeline, Settings screens; logs and usage. |
| Oct 19–27 | Review and rigor flags; chat assistant; reconnect after a loss; Gmail email-logging check. |
| Oct 28–29 | Onboarding (Delivery) board; sections and per-login access; Customer Success with the CS Pipeline and asks; Company home; deal type (new vs existing business); team roles; layout rework (GTM / Onboarding / Customer Success / Account). |
| Nov 2–5 | Closed by; account details; CS quarterly checklist; email timeline grouped into threads with Summarize; daily call coaching from Aircall transcripts. |
| Nov 16 | Deal Source filter (conferences and other sources). |
| Nov 24 | HubSpot tickets on CS deals with status written back; New ticket, Claude-suggested tickets, Create ticket from an email; sales targets from the financial model (Settings → Targets, against the plan, shortfall, demos needed). |
| Nov 24 | Start Customer Success from an onboarding deal handed to CS. |

## What the dashboard writes to HubSpot

The original decision was a read-only integration. These writes were added later, each
behind a button a person clicks (and, for Claude's suggestions, an approval):

| Action | Where | HubSpot change |
|---|---|---|
| Start onboarding | Onboarding → Waiting | Creates a deal in the Onboarding Pipeline, links it to the won deal, company and contacts. |
| Start Customer Success | Customer Success → Waiting | Creates a deal in the CS Pipeline at Active with Live since, links it to the onboarding deal, company and contacts. |
| New ticket / Create ticket from email / approve a suggestion | Customer Success | Creates a ticket in the Support Pipeline, links it to the CS deal, company, contacts and (from an email) the email. |
| Change a ticket's status | Customer Success | Updates the ticket's status. |

The HubSpot private app therefore needs deal and ticket write scopes as well as read scopes
(see [04-integrations-and-hosting.md](04-integrations-and-hosting.md)).

## Rules every part follows

- **Pacific time.** Every date, day boundary, week (Sunday to Saturday) and month is US
  Pacific (`src/lib/time/pacific.ts`). Postgres stores `timestamptz`; the app converts.
- **Money.** HubSpot's Amount is a monthly fee. ACV = Amount × 12. A deal with no Amount
  counts as $300 a month and is flagged. On a CS deal, Amount is the current MRR.
- **HubSpot IDs are the keys.** Synced tables use HubSpot's numeric IDs as primary keys;
  pipelines and stages keep HubSpot's string IDs (see the constants in
  [04-integrations-and-hosting.md](04-integrations-and-hosting.md)).
- **No double creates.** A ticket from an email or a suggestion first claims that email's
  `ticket_suggestions` row (unique index), so a double click or a retry can't create it twice.
  Start onboarding and Start Customer Success claim no row: they check the copy and HubSpot
  for an existing deal first. HubSpot creates are never retried.
- **Pure rules, tested.** Business rules live in pure modules with unit tests; loaders and
  routes only fetch and save.
- **No secrets in the repo.** Keys live in Vercel and Supabase settings; `.env.example`
  lists the names.

## Decisions that override the original spec

`docs/dextr-gtm-dashboard-spec.md` is the original spec and `docs/decisions.md` the first
round of answers (Oct 16). Later decisions changed some of those:

| Earlier | Now |
|---|---|
| Everyone logged in sees everything. | Per-login sections; admins see all (Oct 29). |
| HubSpot integration is read-only. | The writes listed above (Nov). |
| Targets come from per-role ramp tables in Settings. | Targets come from the financial model, imported in Settings → Targets: one line per seller, shared channel or unhired seat; company target = all lines; short = target − closed won (Nov 24). |
| Customer issues in Freshdesk. | Freshdesk dropped; issues are HubSpot tickets in the Support Pipeline on the customer's CS deal (Nov 24). |
| One deals pipeline. | Three: Sales (`default`), Onboarding (`2643252954`), CS Pipeline (`2660655830`). |
| CS MRR undecided. | People type MRR into the CS deal's Amount (Oct 29). |
| Upsells. | A separate deal with Deal type "Existing business": excluded from the sales forecast and quotas. |
