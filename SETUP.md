# Setup (phase 1)

One-time steps to connect the dashboard to your Supabase project and deploy it on Vercel. None of these steps put a key in chat or in git.

## 1. Fill in `.env.local`

In the Supabase dashboard, open **Project Settings > API Keys** and copy these three values into `.env.local`:

| Variable | Where to find it |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Project Settings > Data API > Project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | API Keys > Publishable key (`sb_publishable_…`) |
| `SUPABASE_SECRET_KEY` | API Keys > Secret keys (`sb_secret_…`). Server only |

`.env.local` is ignored by git, so it never gets pushed.

## 2. Create the database table

Open **SQL Editor > New query**, paste the whole of `supabase/migrations/20261016000000_profiles.sql`, and click **Run**. It is safe to run again.

## 3. Auth settings

**Authentication > Sign In / Providers**
- Turn off **Allow new users to sign up**. Only admins create accounts.
- Under **Email**: keep it enabled, turn on **Confirm email**, set **Minimum password length** to 10, and set **Email OTP Expiration** to `86400` (24 hours). The default is 1 hour, which is too short for an invite opened the next morning.

**Authentication > URL Configuration**
- **Site URL**: your Vercel URL, for example `https://dextr-gtm.vercel.app`. Use `http://localhost:3000` until it is deployed.
- **Redirect URLs**: add `http://localhost:3000/**` and `https://<your-vercel-url>/**`.

**Authentication > Emails > Templates**: change the link in two templates so it goes through the app.

*Invite user*. Replace the template body with:
```html
<h2>You're invited to the Dextr GTM dashboard</h2>
<p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite&next=/set-password">Set your password</a></p>
<p>The link works once and expires in 24 hours.</p>
```

*Reset password*. Replace the template body with:
```html
<h2>Reset your Dextr GTM password</h2>
<p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/set-password">Set a new password</a></p>
<p>If you didn't ask for this, ignore this email.</p>
```

**Emails to the team (custom SMTP).** Supabase's built-in email only delivers to people who are members of your Supabase organization, and only a few emails an hour. To invite reps you need custom SMTP: go to **Authentication > Emails > SMTP Settings**. Google Workspace SMTP or Resend's free plan both work.

## 4. Create the first admin (you)

**Authentication > Users > Add user > Create new user**: enter `yatharth@dextr.ai` and a password, and tick **Auto Confirm User**. The database makes this login an admin automatically. After that, invite everyone else from **Settings** inside the app.

## 5. Run it locally

```bash
npm install
npm run dev
```

Open http://localhost:3000 and log in.

## 6. Deploy on Vercel

1. Push this folder to your GitHub repo.
2. In Vercel, **Add New > Project**, import the repo, and keep the defaults (Next.js, Node 24).
3. Under **Environment Variables**, add the same three values from `.env.local`.
4. Deploy. Then put the Vercel URL into Supabase's Site URL and Redirect URLs (step 3).

## Checks

`npm run check` runs the type check, lint, unit tests and a production build.

# Setup (phase 2: HubSpot sync)

## 7. HubSpot access token

In HubSpot: **Settings (gear) > Integrations > Legacy apps** (called **Private Apps** in some accounts) **> Create legacy app > Private**. Name it `Dextr GTM dashboard` and add these read-only scopes:

- `crm.objects.deals.read`
- `crm.objects.companies.read`
- `crm.objects.contacts.read` (also covers calls, meetings, notes and tasks)
- `crm.objects.owners.read`
- `sales-email-read` (logged emails)

Create the app, copy its access token (`pat-…`) and add it to `.env.local` as `HUBSPOT_ACCESS_TOKEN=`.

## 8. Sync tables

In the Supabase SQL editor, run `supabase/migrations/20261016010000_hubspot_sync.sql`.

## 9. Vercel

Add two environment variables to the Vercel project (Settings > Environment Variables), copied from `.env.local`:

- `HUBSPOT_ACCESS_TOKEN`
- `CRON_SECRET` (already generated in `.env.local`)

Then redeploy (Deployments > the latest one > Redeploy), because Vercel only reads new variables on a new deploy.

## 10. The 15-minute schedule

In the Supabase SQL editor, store the two values the scheduler needs:

```sql
select vault.create_secret('<CRON_SECRET from .env.local>', 'cron_secret');
select vault.create_secret('https://dextr-gtm-dashboard.vercel.app', 'app_url');
```

Then run `supabase/migrations/20261016020000_sync_schedule.sql`. Check it with `select * from net._http_response order by created desc limit 5;` a few minutes later: each call should show status 202.

# Setup (phase 3: Aircall sync)

## 11. Aircall API key

An Aircall admin creates one under **Company settings > API Keys > Add a new API key**. Add both values to `.env.local` (and later to Vercel):

```
AIRCALL_API_ID=
AIRCALL_API_TOKEN=
```

The token is shown once; Aircall can't show it again.

## 12. Aircall tables and schedule

In the Supabase SQL editor, run `supabase/migrations/20261016030000_aircall_sync.sql`. It creates the tables and schedules the Aircall sync every 15 minutes (at :02, :17, :32 and :47), using the vault values from step 10.

## 13. Vercel

Add `AIRCALL_API_ID` and `AIRCALL_API_TOKEN` to the Vercel project and redeploy.

## 14. Webhook (optional, for instant updates)

The webhook URL is `https://dextr-gtm-dashboard.vercel.app/api/webhooks/aircall`, with the events `call.created`, `call.answered`, `call.hungup` and `call.ended`. After creating it, copy its token into `AIRCALL_WEBHOOK_TOKEN` in Vercel and redeploy. Until then, calls arrive with the 15-minute sync.

# Setup (phases 4 and 5: forecast and screens)

## 15. Forecast and activity tables

In the Supabase SQL editor, run these in order (each is safe to run again):

1. `supabase/migrations/20261016040000_forecast.sql`: settings, the team roster and Pushed / inactive marks
2. `supabase/migrations/20261016050000_activity.sql`: last touch and timeline lookups for the Activity and Accounts screens
3. `supabase/migrations/20261016060000_review_fixes.sql`: one-transaction Settings saves, "marked by" filled from the profile, and per-deal activity counts for the Accounts page

The full list, oldest first, is every file in `supabase/migrations`, run in filename order.
