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

Open **SQL Editor > New query**, paste the whole of `supabase/migrations/20261016000000_profiles.sql`, and click **Run**.

## 3. Auth settings

**Authentication > Sign In / Providers**
- Turn off **Allow new users to sign up**. Only admins create accounts.
- Under **Email**: keep it enabled and set **Minimum password length** to 10.

No email is ever sent: there are no invite or password-reset emails, so no email templates or SMTP are needed. Admins add people with a starting password in Settings, and people change it themselves (see "Adding people" below).

## 4. Create the first admin (you)

**Authentication > Users > Add user > Create new user**: enter `yatharth@dextr.ai` and a password, and tick **Auto Confirm User**. The database makes this login an admin automatically. After that, add everyone else from **Settings** inside the app.

## Adding people (no emails)

- **Add someone:** Settings > Add someone. Enter their email, name and a starting password (Generate makes a strong one). Send them the password privately, for example on Slack. When they first log in they must choose their own password before they can use the dashboard.
- **Forgotten password:** an admin opens Settings > People with a login > Reset password, sets a new starting password and sends it privately. The person chooses their own again at their next login.
- **Change your password:** Settings > Change your password. It asks for your current password first.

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
- `tickets` (read and write; listed as `crm.objects.tickets.read` and `.write` in some accounts): customer tickets. The dashboard reads the tickets on each CS deal, creates a ticket when someone clicks Create ticket on Customer Success (linked to the deal, its company and contacts, and the email it came from), and saves a ticket's status when it's changed there.
- `crm.objects.deals.write`: for **Start onboarding** (it creates the onboarding deal and links it to the won deal, company and contacts). Apart from tickets, nothing else in the dashboard writes to HubSpot.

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

In the Supabase SQL editor, run these in order:

1. `supabase/migrations/20261016040000_forecast.sql`: settings, the team roster and Pushed / inactive marks
2. `supabase/migrations/20261016050000_activity.sql`: last touch and timeline lookups for the Activity and Accounts screens
3. `supabase/migrations/20261016060000_review_fixes.sql`: one-transaction Settings saves, "marked by" filled from the profile, and per-deal activity counts for the Accounts page
4. `supabase/migrations/20261016070000_call_time.sql`: calls, connected calls and talk time per rep for Home, added up in the database
5. `supabase/migrations/20261016080000_aircall_deal_matching.sql`: puts Aircall calls on deals by phone number, counts a call in both Aircall and HubSpot once, and sets aside calls HubSpot logged twice. Run it before deploying the code that uses it. The next HubSpot sync re-reads all contacts and companies (to pick up mobile numbers), which takes a few minutes.
6. `supabase/migrations/20261016090000_app_logs.sql`: the debug logs behind the Logs page (only yatharth@dextr.ai can see it), a view of the 15-minute scheduler, and a daily clean-up of logs older than 30 days.
7. `supabase/migrations/20261016100000_usage.sql`: the usage meter on the Logs page (database size against the Free Plan's 500 MB, growth per month) and a daily size snapshot.

8. `supabase/functions.sql`: the current version of every database function (see below).
9. `supabase/migrations/20261019000000_review.sql`: reading any table now needs a dashboard login with a profile, not just any signed-in account. Run it after `functions.sql`, which creates the check it uses.
10. `supabase/migrations/20261019020000_chat.sql`: the assistant's chat history. Each person's chats are private to them (admins included), and are deleted 90 days after the last message.
11. `supabase/migrations/20261021000000_reconnect.sql`: reconnecting with lost deals (the "Resurface after (days)" column and who marked a deal reconnected). Run it after `functions.sql`, and before deploying the code that uses it.
12. `supabase/migrations/20261027000000_email_check.sql`: the per-person "Gmail logging" check box in Settings → Team, for someone who owns deals but doesn't log email in HubSpot. Run it, then `functions.sql`, before deploying the code that uses it.
13. `supabase/migrations/20261028000000_delivery.sql`: the Delivery tab's fields on deals (Delivery owner and the Project Management group). Run it, then `functions.sql`, before deploying the code that syncs them.

The full list, oldest first, is every file in `supabase/migrations`, run in filename order, with `supabase/functions.sql` run just before `20261019000000_review.sql`.

## The assistant (chat panel)

The chat button in the bottom-right corner answers questions about the dashboard's data using Claude (Sonnet). It needs `ANTHROPIC_API_KEY` in `.env.local` and in Vercel (Production), from the Anthropic console; set a monthly spend limit on the key there. It reads the same data as the screens, can't change anything, and declines questions outside the dashboard's purpose. Each person can ask 30 questions in 10 minutes and 300 a day. The Logs page shows how many questions were asked, never what was asked.

## Changing a database function

`supabase/functions.sql` holds every function's current definition and is the one place to change them. It is safe to run again at any time: after editing it, paste the whole file into the SQL editor and run it. The migration files are history: they set up a new project once, in order, and are not re-run to change or repair a function.

Run `functions.sql` before deploying code that needs a function it adds or changes. The October 19 review needs it for: atomic sync saves (`sync_replace_stage_history`, `sync_replace_links`, `sync_absorb_merged`), the rate-limited browser error log (`log_browser_error`), the login check (`is_member`) and saving each Settings tab on its own (`save_settings`).

## Reconnecting with lost deals

In HubSpot, the deal property **Resurface after (days)** (internal name `resurface_after_days`, a number, in Deal information) is filled in when a deal is marked Closed Lost. That many days after the loss (Pacific days), the deal shows at the top of Deals → Needs attention for 7 days, until its owner or an admin clicks Reconnect; if nobody does, it drops off. Deals → Reconnect lists every lost deal with a resurface date and where it is. Making the property required on the Closed Lost stage (HubSpot pipeline settings) stops it being skipped.

## Delivery (onboarding projects)

When a sales deal is won, a second deal for the same property goes in HubSpot's **Onboarding Pipeline** (id `2643252954`): link it to the won sales deal and to the same company and contacts, and set **Delivery owner** (internal name `delivery_owner`, a HubSpot user field on deals). The Onboarding tab (`/onboarding`) shows every onboarding deal by stage, with its days in stage, days since the win, last touch and warnings; Onboarding → Waiting lists won deals with no onboarding deal yet. **Start onboarding** next to one creates that onboarding deal in HubSpot for you: pick who owns it (a HubSpot user, set as Deal owner and Delivery owner) and check the name; it's created at the first stage with no Amount, linked to the won deal, its company and contacts, and moves to the board straight away. The Project Management fields on the deal (Start date, Target date, Completed date, Health, Latest update, Links) show there too.

Sales screens, the forecast and Home's numbers count only the Sales Pipeline (`default`), so onboarding deals never count as sales. Someone on the delivery team needs a HubSpot seat to be a Delivery owner, and their Gmail connected to HubSpot for their emails to show on the project's timeline.

## Customers (customer success)

When an onboarding deal reaches Handed to CS, a third deal for the customer goes in HubSpot's **CS Pipeline** (id `2660655830`; stages Active, At risk, and Churned as closed lost): link it to the onboarding deal and to the same company and contacts, set its **Deal owner**, and fill in the **Customer success** group on the deal: **Live since** (`cs_live_since`) and, for each ask, its status (`cs_review_status`, `cs_testimonial_status`, `cs_upsell_status`: Not yet, Asked, Done or Declined) and the date it was asked (`cs_review_asked_on`, `cs_testimonial_asked_on`, `cs_upsell_asked_on`). The internal names matter: the sync reads them. The Customer success tab lists every CS deal with its asks; its Waiting view lists onboarding deals handed to CS with no CS deal yet. Run `supabase/migrations/20261029010000_customers.sql` before deploying. Who sees Customer success is set per login on Settings → Logins.

## Who can read what

Sections (Settings → Logins) are enforced in the database too, not just on screen: `supabase/migrations/20261029020000_section_policies.sql`, after `functions.sql` (it adds `has_section` and `has_any_section`). HubSpot and Aircall data and the team table need a login with any section, since every section shows deal history; forecast and Settings rules, Pushed / inactive overrides and reconnects need Sales. A login with no section reads nothing.

## Home (admins)

Home (`/`) is the admins' overview, and where they land after logging in. Admins see everything and can change Settings and logins; on Settings → Logins, everyone else gets any mix of GTM (the overview, Deals and Pipeline), Onboarding and Customer success. The search box at the top finds an account by company, deal, contact or email; its account page (`/account?company=ID`) shows only the deals in the viewer's own sections. MRR is a deal's **Amount** (the monthly fee): **Live MRR** adds up the Amount on every CS deal that isn't Churned, so customer success keeps that Amount current. **Contracted, not live** is won new business whose customer has no CS deal yet. **Net new MRR** this month is new business won, plus expansion, minus the MRR of customers moved to Churned. An upsell to a live customer is its own sales deal with HubSpot's **Deal type** set to Existing business: it counts as expansion and stays out of the sales forecast and targets. Run `supabase/migrations/20261029030000_deal_type.sql` before deploying (the sync copies Deal type). Each won sales deal on an account page also shows who closed it, from the deal property **Closed by** (internal name `closed_by`, a HubSpot user): the deal owner is who brought the lead in, and Closed by is who closed it; blank until someone fills it in. Run `supabase/migrations/20261102000000_closed_by.sql` before deploying (the sync copies Closed by). Account pages and onboarding project pages also show the property (the company's **Property PMS**, **Property type** and **Number of rooms**) and what they bought (the won deal's **Dextr Products**, Amount as the monthly price, and **Contract duration**), with every contact and a count of calls, emails, meetings and notes; a field HubSpot doesn't have yet shows "Not set". Run `supabase/migrations/20261102010000_account_details.sql` before deploying. The sync only re-reads records that changed, so after adding a synced property, clear its object's row in `sync_state` (for example `update sync_state set cursor_at = null where source = 'hubspot' and object in ('company', 'deal');`) once the new code is live, and the next sync re-reads them all. Customer Success has a quarterly checklist: the tasks on its **Checklist** tab, which anyone who sees Customer Success can edit, are done for every CS deal each quarter. A deal's quarters start on the Pacific date its CS deal was created, and its checklist starts again empty each quarter (earlier ticks stay in `cs_checklist_done`). Run `supabase/migrations/20261102020000_cs_checklist.sql` before deploying.

## Call coaching (GTM → Coaching)

Each weekday from 6 PM Pacific, the dashboard reads Aircall's transcripts of every rep's answered outbound calls of a minute or more that day, sends one request per rep to Claude (Opus) as a batch, and saves the feedback. Reps see their own on **GTM → Coaching** the next morning ("Your feedback for the day"); admins can pick any rep. It uses the existing `ANTHROPIC_API_KEY`, `AIRCALL_API_ID` and `AIRCALL_API_TOKEN`, so there's nothing new to add in Vercel. A rep is matched to their login by email: the Aircall user's email must be the same as their dashboard login's.

1. In the Supabase SQL editor, run `supabase/functions.sql`, then `supabase/migrations/20261105000000_coaching.sql`. It creates the tables, and schedules the job every 15 minutes (most runs do nothing) and a daily clean-up of feedback older than a year.
2. Deploy. The first feedback arrives after 6 PM Pacific on the next weekday.

To redo a day (for example after changing the instructions in `src/lib/coaching/prompt.ts`), call the job with that day; it replaces the day's feedback:

```bash
curl -X POST https://dextr-gtm-dashboard.vercel.app/api/coaching/run -H "Authorization: Bearer $CRON_SECRET" -H "Content-Type: application/json" -d '{"day":"2026-11-04"}'
```

The approved facts Claude checks reps against (prices, results, integrations) are at the top of `src/lib/coaching/prompt.ts`; update them when they change. Failures show on the Logs page under the source `coaching`. Cost is roughly $0.05–0.10 per rep per day.

## LinkedIn (Unipile)

The GTM overview's **LinkedIn activity** table counts, per rep and for the chosen period: messages sent, people messaged and new connections. It is for reps who message from their own LinkedIn (not those on La Growth Machine). The data comes from Unipile: a webhook saves each message a rep sends as it happens, and a backstop job every 15 minutes (at :11, :26, :41, :56) fills gaps. Only metadata is kept (who sent it, to whom, when), never a message's text. Nothing is kept for an account that isn't mapped to a rep, for someone without a selling role, or for anyone on the exclusion list (as for Sajid's emails).

Until the env vars are set, the table and Settings → LinkedIn say "LinkedIn isn't connected yet", with no errors.

1. **Unipile account.** Sign up at unipile.com and create an access token (API key) in its dashboard.
2. **Database.** In the Supabase SQL editor, run `supabase/migrations/20261210000000_linkedin.sql` (its functions are also in `supabase/functions.sql`). Check it took: `select public.linkedin_setup_check();` should list four tables, `"rls": true`, and the job `linkedin-sync` at `11-59/15 * * * *`.
3. **Webhook.** In Unipile, add a webhook endpoint `https://dextr-gtm-dashboard.vercel.app/api/webhooks/unipile` for all accounts, with the events `message.new`, `relation.new`, `account.add`, `account.reconnect`, `account.status.errored` and `account.status.disconnected`. Copy the secret it shows.
4. **Vercel.** Add `UNIPILE_API_KEY` (the token), `UNIPILE_WEBHOOK_SECRET` (the webhook's secret) and, only if Unipile gives you an address other than `https://api.unipile.com`, `UNIPILE_DSN`. Redeploy.
5. **Reps.** In **Settings → LinkedIn**, choose a rep and press **Create connect link**. Send the link to the rep; they open it, sign in to LinkedIn on Unipile's page, and their account is linked to them automatically (the link works for 24 hours). An account connected another way shows up after **Refresh accounts**; pick its rep there.

Unipile allows each LinkedIn account about 100 requests a day per endpoint, so the backstop reads each account about once an hour and only a few chats at a time; the webhook does the real work. A run cut short by that limit says so on the Logs page (source `linkedin`). "Requests sent" and "accepted" aren't counted: Unipile doesn't report them reliably. New connections come from LinkedIn up to 6 hours late.
