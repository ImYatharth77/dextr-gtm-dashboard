# Dextr dashboard: system documentation for the migration

Everything that has been built, what Supabase and Vercel do for it today, and what a
replacement has to provide. Written in December 2026 for the engineering team planning to
move the dashboard off Supabase (and possibly off Vercel). The target platform isn't chosen
yet, so each part says what the current platform does in neutral terms.

Read in this order:

| File | What's in it |
|---|---|
| [01-overview.md](01-overview.md) | What the dashboard is, the stack, how data flows, sections and access, what's been built, what it writes to HubSpot, rules and decisions. |
| [02-database.md](02-database.md) | The Supabase database: every table, column, index, function, Row Level Security policy and scheduled job, app settings shapes, row counts, porting notes. |
| [03-application.md](03-application.md) | The Next.js app: every screen, server action, API route and background job, the business-logic modules, the cache, auth, and every place the code touches Supabase. |
| [04-integrations-and-hosting.md](04-integrations-and-hosting.md) | HubSpot, Aircall and Claude; every environment variable; Vercel hosting; checklists for leaving Vercel and leaving Supabase. |
| [05-migration-plan.md](05-migration-plan.md) | What any replacement must cover, open decisions, a suggested order of work, and how to check nothing was lost. |

Other references in the repo:

- `docs/dextr-gtm-dashboard-spec.md`: the original spec. `docs/decisions.md`: the first
  round of decisions (some since changed; see [01-overview.md](01-overview.md#decisions-that-override-the-original-spec)).
- `SETUP.md`: how the current Supabase and Vercel projects were set up.
- `supabase/migrations/*.sql` (run in filename order) and `supabase/functions.sql`: the
  database, as code.

Secrets are never in these documents. Environment variable names are; their values live in
Vercel's and Supabase's settings.
