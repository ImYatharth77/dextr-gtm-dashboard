# Decisions log

Answers from Yatharth on 2026-10-16 that settle or change the spec. When this file and the spec disagree, this file wins.

## Access

- Only an admin can create accounts. There is no public sign-up.
- (Yatharth, 2026-10-16) No emails at all. An admin adds a person with a starting password and shares it privately; the person must choose their own password at first login. Changing a password asks for the current one. A forgotten password is reset by an admin to a new starting password. This replaces the email invite and reset flow, so no SMTP or email templates are needed.
- Admins: yatharth@dextr.ai, angel@dextr.ai, sajid@dextr.ai.
- Everyone who is logged in sees everything.

## Hosting

- Vercel free plan, Supabase, GitHub. All three already exist and are empty.
- The 15-minute sync is triggered by Supabase's scheduler (pg_cron), because Vercel's free plan only allows daily cron jobs. The Refresh now button triggers the same sync on demand.

## Forecast and metrics

- A deal with no Amount is counted at $300 a month ($3,600 ACV) and flagged. This overrides the GTM Status sheet, which counts it as $0. When we test against the sheet, we apply this one change.
- Alex Woolsey's target counts in the company target ($152,000 reps + $180,000 enterprise = $332,000 in October 2026). She stays off the calling leaderboard and the call sync check, because Aircall is for cold calling.
- No automatic Pushed / inactive. A deal only gets Pushed / inactive when someone sets it by hand. A deal with no recent activity just shows a long time since last touch.
- "This week" runs Sunday to Saturday, Pacific.
- Ramp month: someone who starts on or before the 15th is in Month 1 for the rest of that calendar month. Someone who starts after the 15th stays in Month 1 until the end of the following calendar month.
- HubSpot has one deals pipeline.
- Skipped stages count. A deal that jumps from Qualified Opp to Demo Held also counts as a Demo Scheduled for that period, because every deal goes through every stage.
- (Yatharth, Oct 16) Home's deal numbers are a funnel that always narrows: Qualified ≥ Demo scheduled ≥ Demo held ≥ Closed. Each deal counts once per period, at the furthest of those steps it first reached in the period, and at every step before it. A deal qualified last week and booked today counts as a qualified opp today too. Negotiations or Contract Sent alone don't count. The funnel shows how many reached each step, how many went on, and how many didn't.
- (Default, Oct 16) New funnel step "Demo booked to demo held" with a 70% baseline, not in the spec; adjust it in Settings.
- (Agreed Oct 16) A stage a deal left within 5 minutes was only passed through and doesn't count as reached, on Home and in Pipeline health. Example: Divya stepped Rose Hill Inn from Demo Scheduled through Demo Held and Negotiations to Closed Lost in 7 seconds; it counts as Demo Scheduled then Closed Lost. If the deal lands further along the path, the stages it passed still count as skipped stages.
- A deal counts toward a stage only the first time it reaches it. Moving a deal back to an earlier stage and forward again, reopening a won deal, or bringing a lost deal back adds nothing to Home's counts, because the deal was already there (changed Oct 16 after Yatharth's test).
- Stuck: more than 7 days in the same stage. It is a filter, not an alert.

## Names

- Use HubSpot owner names, with a short display name on screens (for example "Angel Kelchev" shows as "Angel").
- Mubarak has no name in HubSpot. His name is Mubarak Khan.

## HubSpot (phase 2, answered 2026-10-16)

- HubSpot owner 169021207 has a blank name: it is Mubarak Khan.
- Deva Amin, GTM Team and Justin Best are left off every leaderboard and target.
- "Has a next step" means either the custom Next step date or HubSpot's automatic Next activity date (future task or meeting) is in the future.
- Pushed / inactive is stored only in the dashboard's database, with who set it and when. Nothing is written back to HubSpot; the integration is read-only.
- A touch on a deal is any call, email or meeting logged on the deal, on a contact associated with the deal, or on the deal's company. Companies are identified by their domain, so contacts at that domain belong to it.
- Qualified Opps has no "date entered" property in HubSpot, so stage entry dates come from each deal's stage history.

## Aircall (phase 3, answered 2026-10-16)

- Aircall's API counts an outbound call that reaches voicemail as answered, and Aircall has no answering-machine detection. Dextr doesn't use the Power Dialer or Aircall AI Assist, so there is no reliable voicemail signal. For now every answered outbound call counts as connected, and "Went to voicemail" is not shown. Each call's talk time is stored, so a talk-time cutoff can be added later without re-syncing.
- Calls attempted counts outbound calls only. Inbound calls are kept but shown separately.
- Calling numbers count reps only. Angel, Sajid and Alex Woolsey are left off the calling leaderboard and the call sync check.
- Aircall users are matched to HubSpot owners by email.
- Aircall calls on deals (agreed Oct 16). Reps will be asked to put the phone number and email of everyone they talk to on the deal's contacts in HubSpot. A call only in Aircall goes on the deal whose contacts or company have that number (phone or mobile; last ten digits, ignoring formatting and extensions). A shared number (front desk, group main line) goes to the most recently worked deal, open deals first. Calls from before the deal was created still go in its history. Calls that match no deal only count in the rep's calling numbers.
- A call in both Aircall and HubSpot counts once. It's the same call when HubSpot has the Aircall call ID, or else the same number within two minutes of the call by the same rep (paired one to one, closest first, so quick redials don't get mixed up). The HubSpot copy is kept on the deals HubSpot links it to; the Aircall copy is only added when HubSpot doesn't have the call on a deal. Home's calling numbers still come from Aircall only.
- HubSpot holds many calls twice (same rep, same number, same second). From Sept 2, nearly every call by Alex Ramirez (2,209 pairs) and Raghu (1,364 pairs) was logged twice, likely because Aircall is connected to HubSpot twice. The copy without the Aircall ID is marked as a duplicate and left out everywhere. On Oct 15, HubSpot showed 200 calls for Alex Ramirez and 94 for Raghu; the real numbers were 100 and 47.
- (Default, Oct 16) Home's talk time adds up outbound Aircall calls from answered to ended: ringing isn't counted, voicemails left are. Custom date ranges on Home are whole Pacific days, up to a year, and also drive the calling leaderboard and funnel.
- "Calls missing from HubSpot" compares counts per rep per Pacific day. Only about 30% of HubSpot's Aircall calls carry the Aircall call ID, so call-by-call matching is used only for the account timeline flag.
- In October, Divya and Mubarak have no calls in HubSpot, so their Aircall-to-HubSpot connection likely isn't set up. The dashboard's data check will show it.

## Forecast (phase 4, 2026-10-16)

- (Yatharth) Ramp months are stored per person as the calendar month their ramp starts, not worked out from start dates. October 2026 is month 2 for Raghu Ramdas and Alex Ramirez (ramp starts September 2026) and month 1 for Divya Arora, Mubarak Khan and Alex Woolsey (ramp starts October 2026). The after-the-15th rule is applied by whoever sets the month in Settings.
- (Default, matches the GTM sheet) Closed Lost deals are left out of the forecast entirely.
- (Default) Stage entry dates and days in stage are Pacific calendar dates. A deal's current-stage entry date is its latest entry into that stage. Its closed date is when it last entered Closed Won.
- (Yatharth) The GTM sheet's 9 Pushed / inactive marks are not imported. Reps mark their own deals once the screens exist (phase 5). Until then those deals, including REDI (RV Parks) at $76,800 ACV, count in Expected and Ceiling.
- (Yatharth, Oct 16) Expected and Ceiling both count deals from Demo Scheduled onwards. Qualified Opp deals add nothing to either, and a Demo Scheduled deal counts at full ACV in Ceiling unless pushed, so Ceiling is never below Expected. This departs from the GTM Status sheet, which counted Qualified Opps in Expected and left Demo Scheduled out of Ceiling (Alex Woolsey's one Qualified Opp showed $600 Expected against a $0 Ceiling). The engine tests still use the sheet as the answer key, adjusted by this rule.
- (Default, follows the spec's $300 rule) A deal with no Amount also counts toward Ceiling at $3,600 ACV (the sheet counts it as $0 in both).

## Pipeline health (phase 6, 2026-10-16)

- (Default) Win rate, average contract value and sales cycle are all-time, because HubSpot history starts in July 2026.
- (Default) "Single property" means a monthly fee of $300 or less; anything higher counts as a group. Won deals with no Amount are left out of the averages.
- (Default) "No follow-up after demo" measures 24 hours from the demo meeting (the last meeting in the two days before the deal entered Demo Held), or from the stage change if no meeting was logged, because reps often move the stage after following up.
- (Data finding) 62 of 123 deals have no call, email or meeting linked in HubSpot to the deal, its contacts or its company, and some reps log calls as notes. Notes don't count as touches (spec: call, email or meeting).

## Deferred

- Check the dashboard's Oct 15 outbound and outbound-connected counts per rep against Aircall's own dashboard filter (spec "Decisions so far").
- Decide whether to add a talk-time cutoff for voicemails once real numbers are compared.

## Deferred to phase 6 (finishing)

Email setup is no longer needed (see Access: no emails). Nothing is left here.
