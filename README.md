# Dextr GTM dashboard

One dashboard for the sales team, covering everything from first call to closed deal. Data comes from HubSpot and Aircall, and Supabase handles logins. All dates are US Pacific.

- `docs/dextr-gtm-dashboard-spec.md`: the spec. `docs/decisions.md`: answers that override it.
- `docs/*.dc.html`: approved screen mockups. `docs/Dextr GTM Status.xlsx`: answer key for the forecast math.
- `SETUP.md`: how to connect Supabase and deploy on Vercel.

## Build phases

1. Skeleton: Next.js, Supabase login, app shell (done)
2. HubSpot sync every 15 minutes, plus Refresh now (done)
3. Aircall sync (built; switched off until the Aircall API key is added)
4. Forecast engine, tested against the GTM Status sheet (done)
5. Screens: Home, Activity, Pipeline, Accounts, Settings (done)
6. Finishing: error pages, pipeline health metrics (done); email setup and production URLs in Supabase (to do, see SETUP.md step 3)

## Where things are

- `src/lib/hubspot`, `src/lib/aircall`, `src/lib/sync`: the syncs into Supabase
- `src/lib/forecast`: the forecast engine (`engine.ts`) and its loader
- `src/lib/activity`, `src/lib/metrics`: last touch, flags, stage counts, pipeline health
- `src/app/(dashboard)`: the five screens
- `supabase/migrations`: every SQL file, in the order to run them

## Commands

```bash
npm run dev     # http://localhost:3000
npm run check   # typecheck, lint, unit tests, production build
```
