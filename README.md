# Dextr GTM dashboard

One dashboard for the sales team, covering everything from first call to closed deal. Data comes from HubSpot and Aircall, and Supabase handles logins. All dates are US Pacific.

- `docs/dextr-gtm-dashboard-spec.md`: the spec. `docs/decisions.md`: answers that override it.
- `docs/*.dc.html`: approved screen mockups. `docs/Dextr GTM Status.xlsx`: answer key for the forecast math.
- `SETUP.md`: how to connect Supabase and deploy on Vercel.

## Build phases

1. Skeleton: Next.js, Supabase login, app shell (done)
2. HubSpot sync
3. Aircall sync
4. Forecast engine
5. Screens
6. Finishing

## Commands

```bash
npm run dev     # http://localhost:3000
npm run check   # typecheck, lint, unit tests, production build
```
