# Dextr GTM Dashboard: working spec (draft 1)

Working copy for review. Nothing here is final until we've gone through it together.

## What this is

One dashboard for the whole sales team, covering everything from the first call to a closed deal. Everyone logs in with their own email and password, and everyone sees everything, including each other's numbers. Onboarding after Closed Won is out of scope for now.

The goal is rigor: every open deal has an owner, a recent touch, and a next step, and every call and email actually shows up in the data.

## Where the data comes from

Aircall gives us every call: which rep, when, direction (inbound or outbound), whether it was answered, and duration. Calls arrive through a webhook the moment they end, plus a sync every 15 minutes as a safety net.

HubSpot gives us deals (stage, amount, owner, stage entry dates), companies, contacts, owners, and the activity logged against each account: emails (from the Gmail extension), meetings, notes, and calls synced from Aircall.

A Refresh now button at the top of every screen pulls the latest changes from HubSpot and Aircall on demand, on top of the 15-minute sync.

Supabase holds a short-lived copy of both so page loads are fast and we stay inside the rate limits. It also handles logins.

Reps are matched across the two systems by email address.

## Metric definitions

### Activity (the numbers from your current sheets)

| Metric | Definition | Source |
|---|---|---|
| Calls attempted | Outbound calls made by the rep | Aircall |
| Calls connected | Matches Aircall's "outbound connected" filter, excluding voicemails | Aircall |
| Went to voicemail | Outbound calls that landed in voicemail, shown separately and not counted as connected | Aircall |
| Connect rate | Calls connected ÷ calls attempted | Calculated |
| Qualified opps | Deals that entered the Qualified Opp stage in the period, credited to the deal owner | HubSpot stage entry date |
| Demos scheduled | Deals that entered Demo Scheduled in the period | HubSpot stage entry date |
| Demos held | Deals that entered Demo Held in the period | HubSpot stage entry date |
| Deals closed | Deals that entered Closed Won in the period | HubSpot stage entry date |
| ARR booked | Sum of Amount × 12 for deals closed in the period | HubSpot |

ARR means Annual Recurring Revenue. We use the date a deal *entered* each stage rather than the close date field, because close dates are auto-filled and unreliable.

Each rep's funnel is shown next to the baseline conversion rates you already use (75% attempted to connected, 10% connected to qualified, 40% qualified to demo, 33% demo to close), so it's obvious which step is leaking.

### Pipeline and revenue

| Metric | Definition |
|---|---|
| ARR booked vs target | ARR booked this month against each rep's ramped monthly target, and the team total |
| Open pipeline | Amount × 12 for all open deals, by stage |
| Weighted pipeline | Open pipeline × stage probability (Qualified Opp 10%, Demo Scheduled 20%, Demo Held 40%, Negotiations 60%, Contract Sent 90%). These are Yatharth's percentages from the GTM Status sheet and override HubSpot's |
| Pipeline coverage | Weighted pipeline ÷ ARR still needed to hit this month's target |
| Win rate | Deals closed won ÷ deals that reached Demo Held and then closed (won or lost) |
| Average contract value | Average Amount × 12 of closed won deals, split single property vs group |
| Sales cycle | Median days from Demo Held to Closed Won |

### Monthly forecast (from the Dextr GTM Status sheet)

Every open deal gets a timing status, checked in this order:

| Order | Rule | Timing status | Chance it lands this month |
|---|---|---|---|
| 1 | Stage is Closed Won | Closed | Counts in full if closed this month |
| 2 | A manual override is set on the deal | The override (usually Pushed / inactive) | Pushed / inactive is 0% |
| 3 | Stage is Qualified Opp | Early: Qualified Opp | 10% |
| 4 | Stage is Demo Scheduled | Early: Demo Scheduled | 25% |
| 5 | No date for when the deal entered its stage | Past pace | 50% |
| 6 | Days in stage more than double the typical days | Stalled | 25% |
| 7 | Days in stage more than the typical days | Past pace | 50% |
| 8 | Stage entry date plus typical days falls on or before month end | On pace | 100% |
| 9 | That date falls within 7 days after month end | First week next month | 50% |
| 10 | Anything later | Later next month | 0% |

Typical days to close: Demo Held 30, Negotiations 12, Contract Sent 10.

Expected this month = ACV × chance it lands this month × stage probability. Ceiling = full ACV for every deal at Demo Held, Negotiations or Contract Sent, unless it is Pushed / inactive. A deal with no Amount in HubSpot is counted at $300 a month, the single-property price, and flagged.

Ramp targets (monthly ACV): month 1 $36,000, month 2 $40,000, month 3 $44,000, month 4 $48,000, month 5 $52,000, month 6 onward $55,000.

### Rigor (the "nothing slips" list)

| Flag | Rule |
|---|---|
| No recent touch | Open deal with no call, email or meeting for more than 3 days turns amber. Filters for more than 3, 7 and 10 days |
| No next step | Open deal with no future task or meeting scheduled |
| No follow-up after demo | Demo Held with no email or call within 24 hours |
| Stuck | Deal in the same stage for more than Y days |
| Past due | Deal past Demo Held for more than 30 days without closing |

Each flagged row shows the owner, so the gap has a name on it.

### Data audit

| Check | Rule |
|---|---|
| Calls not syncing | Per rep, per day: calls in Aircall vs calls logged in HubSpot. Any gap is flagged |
| Email not connected | Rep with open deals but no emails logged in HubSpot in the last few days |
| Missing amount | Open deal at Demo Held or later with no Amount |

### Parked for later

Commit forecast accuracy, until close dates are set honestly for a month or two. Activation (Closed Won to live), since onboarding is out of scope.

## Screens for version 1

**Home.** Team totals for today, this week, and this month across the activity metrics. Below that, a leaderboard with one row per rep and the same columns, sortable. Then ARR booked vs target per rep.

**Rigor.** The flag list above, grouped by rep, plus the data audit checks.

**Pipeline.** Open deals by stage with weighted value, and the monthly forecast.

**Account page.** Click any company and see one timeline: every call, email, meeting, note and stage change, newest first, with who did it and when. At the top, the deal, owner, days since last touch, and next scheduled step. This page pulls live from HubSpot and Aircall when opened.

## Decisions so far

Calls connected uses Aircall's "outbound connected" filter. During the build we check our API count against that filter in the Aircall dashboard for the same day, since the filter's exact logic isn't documented in the API.

Voicemails are kept out of connected and shown as their own count. Whether the Aircall API reliably marks an outbound call as voicemail still needs checking against real call records.

Leadership-owned deals (Angel, Sajid) count in team totals but stay off the leaderboard.

Targets shown are the ramp table from the GTM Status sheet ($36,000, $40,000, $44,000, $48,000, $52,000, then $55,000 a month).

Alex Woolsey (she) owns enterprise deals in HubSpot, which are pulled like everyone else's. Her targets follow the same ramp, scaled up and rounded: $180,000, $200,000, $220,000, $240,000, $260,000, then $275,000 a month. She is in ramp month 1 in October 2026. She has no Aircall data, so she appears on the revenue leaderboard against her $3M annual target but not on the calling leaderboard or the call sync check.

Aircall login emails match HubSpot user emails, so reps are matched by email.

All times are shown and calculated in US Pacific time. Every timestamp from HubSpot and Aircall is converted to Pacific, even when a rep works from India, and every filter (today, this week, this month, days since last touch) uses Pacific midnight as the day boundary.

The Activity screen lists every deal created in HubSpot, open and closed, not every contact or lead.

Pushed / inactive is set from a dropdown on each deal in the Activity screen. The deal owner (any rep) or an admin can set it, and the dashboard shows who set it and when. Deals with no activity for 30+ days are marked automatically.

## Still open

How many days in one stage before a deal is flagged as stuck.
