import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAccount } from "@/lib/activity/account";
import { attentionQueue } from "@/lib/activity/attention";
import { loadActivity } from "@/lib/activity/load";
import { FLAG_LABELS } from "@/lib/activity/rigor";
import { cachedDealCompanies, cachedRpcValue, SYNCED } from "@/lib/data/cached";
import { dataCheckSentences, loadDataChecks } from "@/lib/data-checks";
import { STAGE_LABELS, TIMING_LABELS } from "@/lib/forecast/engine";
import { loadForecastView } from "@/lib/forecast/load";
import { dateSpan, monthName } from "@/lib/format";
import { loadHome } from "@/lib/home/load";
import { ASK_STATUS_LABELS, WARNING_LABELS as CUSTOMER_WARNING_LABELS } from "@/lib/customers/build";
import { loadCustomers } from "@/lib/customers/load";
import { loadCompany } from "@/lib/company/load";
import { WARNING_LABELS } from "@/lib/delivery/build";
import { loadDelivery } from "@/lib/delivery/load";
import type { Section } from "@/lib/access";
import { loadOwnerDirectory } from "@/lib/owners";
import { customRange, pacificDateKey, periodRange, type Range } from "@/lib/time/pacific";
import { dealSummary, filterDeals, personActivityDigest, type RawPersonActivity, hoursMinutes, matchOwners, nameMatches, pct, timelineDigest, type DealFilters } from "./shape";

// What the chat assistant can look up. Every tool is read-only and reads the
// same loaders as the screens (through the 15-minute cache, after checking
// the visitor's login), so its numbers match the dashboard.

export const TOOLS: Anthropic.Tool[] = [
  {
    name: "team_numbers",
    description:
      "The team's activity for a period, as on Home: totals (calls attempted, connected, talk time, qualified opps, demos scheduled, demos held, deals closed, ACV closed) with the same stretch of the previous period, each rep's leaderboard row (calls, connect rate, talk time and their deal counts), and the team funnel's conversion rates against baselines. Use for 'who is doing best', conversion, calls and activity questions.",
    input_schema: {
      type: "object",
      properties: {
        period: { type: "string", enum: ["today", "week", "month", "custom"], description: "today, this week (Sunday to Saturday), this month, or a custom range of Pacific dates." },
        from: { type: "string", description: "Custom range start, YYYY-MM-DD (Pacific)." },
        to: { type: "string", description: "Custom range end, YYYY-MM-DD (Pacific), inclusive." },
      },
      required: ["period"],
    },
  },
  {
    name: "find_deals",
    description:
      "Search and filter deals, as on the Deals screen's All deals view. Returns how many match and up to 40 of them with stage, owner, ACV, timing, days in stage, days since last touch, last activity, next step, warnings and a link. Open deals unless status says otherwise.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words in the deal or company name." },
        owner: { type: "string", description: "Owner's name or first name." },
        stage: { type: "string", enum: Object.values(STAGE_LABELS) },
        status: { type: "string", enum: ["open", "won", "lost", "all"] },
        warning: { type: "string", enum: Object.values(FLAG_LABELS) },
        untouched_over_days: { type: "integer", description: "Only deals with no call, email or meeting for more than this many days (or never)." },
        amount: { type: "string", enum: ["missing", "set"], description: "missing: deals with no Amount in HubSpot, at any stage. (The 'No amount' warning only covers Demo Held and later.)" },
        sort: { type: "string", enum: ["acv", "last_touch", "name", "days_in_stage"], description: "acv: biggest first. last_touch: longest untouched first. days_in_stage: longest first." },
        limit: { type: "integer", description: "How many to return, up to 40. Default 15." },
      },
    },
  },
  {
    name: "deal_details",
    description:
      "Everything about one deal, as on its account page: stage, value, owner, company and main contact, days in stage and since last touch, next step, warnings, its forecast (timing status, chance of landing this month, expected and ceiling), the last 30 days of activity and its latest history (calls, emails, meetings, notes, stage changes). Give deal_id when known, or the deal's name; several matches come back as a list to choose from.",
    input_schema: {
      type: "object",
      properties: {
        deal_id: { type: "integer" },
        name: { type: "string", description: "The deal or company name, or part of it." },
      },
    },
  },
  {
    name: "forecast",
    description:
      "This month's revenue forecast, as on Pipeline: company closed, expected and ceiling against target, each person against their target from the sales plan (the financial model), open pipeline by stage and coverage. With rep, also that person's open deals and what each adds to expected and ceiling.",
    input_schema: {
      type: "object",
      properties: { rep: { type: "string", description: "A person's name or first name, to include their deals." } },
    },
  },
  {
    name: "needs_attention",
    description: "Open deals with warnings, most urgent first, grouped by owner, each warning with what to do about it, as in the Deals screen's Needs attention view.",
    input_schema: {
      type: "object",
      properties: {
        owner: { type: "string", description: "Only this owner's deals." },
        limit: { type: "integer", description: "Deals per owner, up to 20. Default 8." },
      },
    },
  },
  {
    name: "person_activity",
    description:
      "One person's activity over a period: calls (from Aircall: attempted, connected, talk time), emails they sent to addresses outside dextr.ai, how many outside people they emailed, how many of those wrote back (people who replied; automatic answers and calendar responses don't count), meeting invitations accepted, and meetings. Gives totals, a count per Pacific day, and the latest calls, emails and meetings with their deals. Use for 'what did X do', 'did X send emails / make calls', and one person's activity on a day or range.",
    input_schema: {
      type: "object",
      properties: {
        person: { type: "string", description: "The person's name or first name." },
        period: { type: "string", enum: ["today", "yesterday", "week", "month", "custom"], description: "today, yesterday, this week (Sunday to Saturday), this month, or a custom range of Pacific dates." },
        from: { type: "string", description: "Custom range start, YYYY-MM-DD (Pacific)." },
        to: { type: "string", description: "Custom range end, YYYY-MM-DD (Pacific), inclusive." },
      },
      required: ["person", "period"],
    },
  },
  {
    name: "delivery",
    description:
      "Onboarding projects, as on the Onboarding screen: each property in HubSpot's Onboarding Pipeline with its stage, delivery owner, days in stage, days since the sales deal was won, days since last touch, target date, health, latest update, warnings and a link; how many are in each stage; and the won sales deals with no onboarding deal yet. Use for 'where is X at', 'what is <delivery person> working on', go-live and onboarding questions.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words in the property or sales deal name." },
        delivery_owner: { type: "string", description: "Delivery owner's name or first name." },
        include_finished: { type: "boolean", description: "Also projects handed to CS or lost. Default false." },
      },
    },
  },
  {
    name: "customers",
    description:
      "Customers, as on the Customer Success screen: each live customer in HubSpot's CS Pipeline (Active, At risk, Churned) with its owner, live-since date, the onboarding deal it came from, its asks (review, testimonial, upsell: Not yet, Asked, Done or Declined, with the date asked), warnings and a link; counts by stage and by ask; and the onboarding deals handed to CS with no CS deal yet. Use for customer success questions: who is at risk, who hasn't been asked for a review, testimonial or upsell yet, whose ask needs a follow-up.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words in the customer or onboarding deal name." },
        owner: { type: "string", description: "Customer owner's name or first name." },
        not_asked: { type: "string", enum: ["review", "testimonial", "upsell"], description: "Only customers not yet asked for this." },
        include_churned: { type: "boolean", description: "Also churned customers. Default false." },
      },
    },
  },
  {
    name: "company",
    description:
      "The whole company, as on Home (admins only): live MRR (current customers' CS deal Amounts), contracted-not-live MRR (won new business with no live customer yet), this month's net new MRR (new + expansion − churned), this month's sales forecast against target (ACV), how many deals and customers are at each step from pipeline to live, the hand-offs nobody has picked up, and what needs attention in each team. Use for MRR, growth, churn and cross-team questions.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "data_checks",
    description: "Whether data is reaching HubSpot: calls in Aircall but missing from HubSpot today, and people with open deals but no emails sent outside Dextr in the last 3 working days (received and internal emails don't count).",
    input_schema: { type: "object", properties: {} },
  },
];

/** The section each tool reads. Someone only gets the tools for sections they see. */
const TOOL_SECTION: Record<string, Section> = {
  team_numbers: "sales",
  find_deals: "sales",
  deal_details: "sales",
  forecast: "sales",
  needs_attention: "sales",
  person_activity: "sales",
  data_checks: "sales",
  delivery: "delivery",
  customers: "customers",
  company: "company",
};

/** The tools for these sections. */
export function toolsFor(sections: Section[]): Anthropic.Tool[] {
  return TOOLS.filter((t) => sections.includes(TOOL_SECTION[t.name]));
}

/** A short phrase shown in the panel while a tool runs. */
export const TOOL_STATUS: Record<string, string> = {
  team_numbers: "Checking the team's numbers",
  find_deals: "Searching deals",
  deal_details: "Reading the deal's history",
  forecast: "Checking the forecast",
  needs_attention: "Checking what needs attention",
  data_checks: "Checking data quality",
  person_activity: "Looking at their activity",
  delivery: "Checking onboarding",
  customers: "Checking customers",
  company: "Checking the company's numbers",
};

type Input = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : undefined);

/** Runs one tool. Errors come back as { error } for the assistant to explain, not thrown. */
export async function runTool(name: string, input: Input, ctx: { db: SupabaseClient; now: Date; sections: Section[] }): Promise<unknown> {
  if (TOOL_SECTION[name] && !ctx.sections.includes(TOOL_SECTION[name])) return { error: "This person doesn't have access to that section." };
  try {
    switch (name) {
      case "team_numbers":
        return await teamNumbers(input, ctx.now);
      case "find_deals":
        return await findDeals(input, ctx.now);
      case "deal_details":
        return await dealDetails(input, ctx);
      case "forecast":
        return await forecast(input, ctx.now);
      case "needs_attention":
        return await needsAttention(input, ctx.now);
      case "person_activity":
        return await personActivity(input, ctx.now);
      case "delivery":
        return await delivery(input, ctx.now);
      case "customers":
        return await customers(input, ctx.now);
      case "company":
        return await company(ctx.now);
      case "data_checks": {
        const c = await loadDataChecks(ctx.now);
        return { problems: dataCheckSentences(c), aircall_connected: c.aircallConnected, calls_today: c.calls, emails_last_3_working_days: c.emails };
      }
      default:
        return { error: `No tool called ${name}.` };
    }
  } catch (err) {
    return { error: `Couldn't look that up: ${err instanceof Error ? err.message : String(err)}` };
  }
}

async function teamNumbers(input: Input, now: Date) {
  const period = (["today", "week", "month", "custom"] as const).find((p) => p === input.period) ?? "month";
  const from = str(input.from);
  const to = str(input.to);
  if (period === "custom" && (!from || !to)) return { error: "A custom period needs both from and to, as YYYY-MM-DD." };
  const home = await loadHome(now, period === "custom" ? from : undefined, period === "custom" ? to : undefined);
  if (period === "custom" && home.customInvalid) return { error: "That date range isn't valid. Use YYYY-MM-DD, from on or before to, at most a year." };
  const d = home.periods[period];
  if (!d) return { error: "No data for that period." };
  const totals = (t: typeof d.totals) => ({
    calls_attempted: t.calls,
    connected: t.connected,
    talk_time: hoursMinutes(t.talk),
    qualified_opps: t.qualified,
    demos_scheduled: t.demosScheduled,
    demos_held: t.demosHeld,
    deals_closed: t.closed,
    acv_closed: t.acvClosed,
  });
  return {
    period: d.label,
    aircall_connected: home.aircallConnected,
    totals: totals(d.totals),
    previous: d.previous ? { compared_with: d.previous.label, totals: totals(d.previous.totals) } : null,
    reps: d.reps.map((r) => ({
      name: r.name,
      calls_attempted: r.calls,
      connected: r.connected,
      connect_rate: r.calls ? pct((r.connected ?? 0) / r.calls) : null,
      talk_time: hoursMinutes(r.talk),
      qualified_opps: r.qualified,
      demos_scheduled: r.demosScheduled,
      demos_held: r.demosHeld,
      closed: r.closed,
      acv_closed: r.acvClosed,
      link: `/deals?view=all&owner=${encodeURIComponent(r.name)}`,
    })),
    not_ranked: home.offLeaderboard,
    email_activity: d.emails.map((e) => ({ name: e.name, role: e.role, emails_sent_outside_dextr: e.sent, people_emailed: e.people, people_who_replied: e.replied, meetings_accepted: e.accepted })),
    team_funnel: d.funnel.map((f) => ({ step: f.step, total: f.from, moved_to_next_stage: f.to, drop_offs: f.from === null || f.to === null ? null : Math.max(0, f.from - f.to), actual: pct(f.actual), baseline: pct(f.baseline) })),
    data_check: home.dataCheck,
  };
}

async function findDeals(input: Input, now: Date) {
  const [{ deals }, companies] = await Promise.all([loadActivity(now), cachedDealCompanies()]);
  const status = (["open", "won", "lost", "all"] as const).find((s) => s === input.status);
  const sort = (["acv", "last_touch", "name", "days_in_stage"] as const).find((s) => s === input.sort);
  const f: DealFilters = { query: str(input.query), owner: str(input.owner), stage: str(input.stage), status, warning: str(input.warning), untouchedOverDays: int(input.untouched_over_days), amount: (["missing", "set"] as const).find((a) => a === input.amount), sort, limit: int(input.limit) };
  const r = filterDeals(deals, f, new Map(companies));
  if (f.owner && r.owners_matched?.length === 0) return { error: `No deal owner matches "${f.owner}".`, owners: [...new Set(deals.map((d) => d.owner))].sort() };
  return { matching: r.total, matching_by_owner: r.by_owner, matching_total_acv: r.total_acv, matching_without_amount: r.without_amount, showing: r.shown.length, owners_matched: r.owners_matched, deals: r.shown };
}

async function dealDetails(input: Input, ctx: { db: SupabaseClient; now: Date }) {
  const [{ deals }, companies, view] = await Promise.all([loadActivity(ctx.now), cachedDealCompanies(), loadForecastView(ctx.now)]);
  const companyOf = new Map(companies);
  let id = int(input.deal_id);
  const name = str(input.name);
  if (!id && name) {
    const hits = deals.filter((d) => nameMatches(d.name, name) || nameMatches(companyOf.get(d.id), name));
    if (hits.length === 0) return { error: `No deal matches "${name}".` };
    if (hits.length > 1) return { several_match: true, deals: hits.slice(0, 10).map((d) => dealSummary(d, companyOf.get(d.id) ?? null)) };
    id = hits[0].id;
  }
  if (!id) return { error: "Give a deal_id or a name." };
  const [account, summary] = [await loadAccount(ctx.db, id, ctx.now), deals.find((d) => d.id === id)];
  if (!account) return { error: "That deal isn't in the dashboard. It may have been deleted or merged in HubSpot." };
  const f = view.forecast.deals.find((d) => d.id === id);
  return {
    deal: summary ? dealSummary(summary, companyOf.get(id) ?? null) : { id, name: account.deal.name, link: `/deals?deal=${id}` },
    monthly_fee: account.deal.amountMonthly,
    company: account.company,
    main_contact: account.mainContact,
    contacts: account.contactCount,
    marked_pushed: summary?.pushed ? `by ${summary.pushed.by ?? "someone"}` : false,
    forecast: f
      ? { timing: TIMING_LABELS[f.timing], chance_this_month: pct(f.chance), stage_probability: pct(f.probability), expected: Math.round(f.expected), ceiling: Math.round(f.ceiling), counted_at_assumed_amount: f.noAmount }
      : null,
    last_30_days: account.last30,
    history: timelineDigest(account.timeline, 15, ctx.now),
    more_history_on_page: account.timeline.length > 15,
  };
}

async function forecast(input: Input, now: Date) {
  const view = await loadForecastView(now);
  const f = view.forecast;
  const rep = str(input.rep);
  const out: Record<string, unknown> = {
    month: monthName(f.month),
    company: { target: f.company.target, closed: Math.round(f.company.closed), expected: Math.round(f.company.expected), ceiling: Math.round(f.company.ceiling) },
    people: f.members.map((m) => ({ name: m.name, role: m.role, ramp_month: m.rampMonth, target: m.target, closed: Math.round(m.closed), expected: Math.round(m.expected), ceiling: Math.round(m.ceiling), expected_vs_target: m.target ? pct(m.expected / m.target) : null })),
    leadership: { closed: Math.round(f.leadership.closed), expected: Math.round(f.leadership.expected), ceiling: Math.round(f.leadership.ceiling) },
    by_stage: f.byStage.map((s) => ({ stage: STAGE_LABELS[s.stage], deals: s.deals, pipeline_acv: Math.round(s.pipelineAcv), weighted: Math.round(s.weighted), expected: Math.round(s.expected), ceiling: Math.round(s.ceiling) })),
    coverage: !f.company.target ? "no plan target this month" : f.coverage === null ? "target already met" : `${f.coverage.toFixed(2)}x`,
    missing_amount_counted_at_monthly: view.settings.missingAmountMonthly,
  };
  if (rep) {
    const names = [...view.owners.values()].map((o) => o.name);
    const matched = matchOwners(names, rep);
    if (!matched.length) return { ...out, rep_error: `No one called "${rep}". People: ${names.join(", ")}.` };
    const ids = new Set([...view.owners.entries()].filter(([, o]) => matched.includes(o.name)).map(([id]) => id));
    out.rep_deals = f.deals
      .filter((d) => d.ownerId !== null && ids.has(d.ownerId) && d.stage !== "closed_won")
      .sort((a, b) => b.expected - a.expected)
      .map((d) => ({ id: d.id, name: d.name, stage: STAGE_LABELS[d.stage], acv: d.acv, timing: TIMING_LABELS[d.timing], expected: Math.round(d.expected), ceiling: Math.round(d.ceiling), link: `/deals?deal=${d.id}` }));
    out.rep_matched = matched;
  }
  return out;
}

async function needsAttention(input: Input, now: Date) {
  const { deals, rigor } = await loadActivity(now);
  const owner = str(input.owner);
  const limit = Math.max(1, Math.min(20, int(input.limit) ?? 8));
  let groups = attentionQueue(deals.map((d) => ({ ...d, pushed: d.pushed !== null })), rigor);
  if (owner) {
    const matched = matchOwners(groups.map((g) => g.owner), owner);
    if (!matched.length) return { error: `No one called "${owner}" has deals needing attention.`, owners: groups.map((g) => g.owner) };
    groups = groups.filter((g) => matched.includes(g.owner));
  }
  return {
    open_deals: deals.filter((d) => d.open).length,
    needing_attention: groups.reduce((n, g) => n + g.deals.length, 0),
    by_owner: groups.map((g) => ({
      owner: g.owner,
      deals: g.deals.length,
      most_urgent: g.deals.slice(0, limit).map(({ deal, fixes }) => ({ id: deal.id, name: deal.name, stage: deal.stageLabel, acv: deal.acv, link: `/deals?deal=${deal.id}`, to_do: fixes.map((x) => `${x.label}: ${x.fix}`) })),
    })),
  };
}

async function personActivity(input: Input, now: Date) {
  const person = str(input.person);
  if (!person) return { error: "Say whose activity to look at." };
  const directory = await loadOwnerDirectory();
  const people = [...directory.values()];
  const matched = matchOwners(people.map((p) => p.name), person);
  if (!matched.length) return { error: `No one called "${person}".`, people: people.filter((p) => p.role).map((p) => p.name).sort() };
  if (matched.length > 1) return { several_match: true, people: matched };
  const who = people.find((p) => p.name === matched[0])!;

  const period = (["today", "yesterday", "week", "month", "custom"] as const).find((p) => p === input.period) ?? "today";
  let range: Range | null;
  let label: string;
  if (period === "custom") {
    const from = str(input.from);
    const to = str(input.to);
    range = customRange(from, to);
    if (!range) return { error: "That date range isn't valid. Use YYYY-MM-DD, from on or before to, at most a year." };
    label = dateSpan(from!, to!);
  } else if (period === "yesterday") {
    const day = pacificDateKey(new Date(periodRange("today", now).start.getTime() - 1));
    range = customRange(day, day)!;
    label = `yesterday (${dateSpan(day, day)})`;
  } else {
    range = periodRange(period, now);
    label = period === "today" ? "today" : period === "week" ? "this week" : "this month";
  }

  const raw = await cachedRpcValue<RawPersonActivity>(SYNCED, "person_activity", { p_owner_id: who.id, p_user_email: who.email, p_start: range.start.toISOString(), p_end: range.end.toISOString() });
  return { person: who.name, period: label, calls_counted: who.email ? "Aircall calls by this person's email" : "none: no email to match Aircall calls to", ...personActivityDigest(raw) };
}

async function delivery(input: Input, now: Date) {
  const { projects, waiting, summary } = await loadDelivery(now);
  const query = str(input.query);
  const owner = str(input.delivery_owner);
  let list = input.include_finished === true ? projects : projects.filter((p) => !p.done);
  if (query) list = list.filter((p) => nameMatches(p.name, query) || nameMatches(p.salesDeal?.name, query));
  if (owner) {
    const matched = matchOwners([...new Set(projects.map((p) => p.deliveryOwner).filter((n): n is string => !!n))], owner);
    if (!matched.length) return { error: `No delivery owner matches "${owner}".`, delivery_owners: [...new Set(projects.map((p) => p.deliveryOwner).filter(Boolean))].sort() };
    list = list.filter((p) => p.deliveryOwner && matched.includes(p.deliveryOwner));
  }
  return {
    in_onboarding: summary.open,
    by_stage: summary.byStage.map((s) => ({ stage: s.label, projects: s.count })),
    needing_attention: summary.needsAttention,
    average_days_won_to_go_live: summary.avgDaysToGoLive,
    matching: list.length,
    projects: list.slice(0, 40).map((p) => ({
      id: p.id,
      name: p.name,
      stage: p.stageLabel,
      finished: p.done,
      delivery_owner: p.deliveryOwner,
      days_in_stage: p.daysInStage,
      days_since_won: p.daysSinceWon,
      days_since_last_touch: p.daysSinceTouch,
      target_date: p.targetDate,
      health: p.health,
      latest_update: p.latestUpdate,
      sales_deal: p.salesDeal ? { name: p.salesDeal.name, sold_by: p.salesDeal.owner, won: p.salesDeal.wonAt ? pacificDateKey(p.salesDeal.wonAt) : null, link: `/deals?deal=${p.salesDeal.id}` } : null,
      warnings: p.warnings.map((w) => WARNING_LABELS[w]),
      link: `/onboarding?project=${p.id}`,
    })),
    won_waiting_for_onboarding: waiting.map((w) => ({ name: w.name, sold_by: w.owner, won: w.wonAt ? pacificDateKey(w.wonAt) : null, days_waiting: w.daysSinceWon, link: `/deals?deal=${w.id}` })),
  };
}

async function customers(input: Input, now: Date) {
  const { customers: all, waiting, summary } = await loadCustomers(now);
  const query = str(input.query);
  const owner = str(input.owner);
  const notAsked = (["review", "testimonial", "upsell"] as const).find((k) => k === input.not_asked);
  let list = input.include_churned === true ? all : all.filter((c) => !c.churned);
  if (query) list = list.filter((c) => nameMatches(c.name, query) || nameMatches(c.onboardingDeal?.name, query));
  if (owner) {
    const owners = [...new Set(all.map((c) => c.owner).filter((n): n is string => !!n))];
    const matched = matchOwners(owners, owner);
    if (!matched.length) return { error: `No customer owner matches "${owner}".`, owners: owners.sort() };
    list = list.filter((c) => c.owner && matched.includes(c.owner));
  }
  if (notAsked) list = list.filter((c) => c.asks.some((a) => a.key === notAsked && a.status === "not_yet"));
  return {
    current_customers: summary.current,
    by_stage: summary.byStage.map((s) => ({ stage: s.label, customers: s.count })),
    needing_attention: summary.needsAttention,
    asks: summary.asks.map((a) => ({ ask: a.label, ...Object.fromEntries(Object.entries(a.counts).map(([k, n]) => [ASK_STATUS_LABELS[k as keyof typeof ASK_STATUS_LABELS], n])) })),
    matching: list.length,
    customers: list.slice(0, 40).map((c) => ({
      id: c.id,
      name: c.name,
      stage: c.stageLabel,
      churned: c.churned,
      owner: c.owner,
      live_since: c.liveSince,
      onboarding_deal: c.onboardingDeal ? { name: c.onboardingDeal.name, link: `/onboarding?project=${c.onboardingDeal.id}` } : null,
      asks: c.asks.map((a) => ({ ask: a.label, status: ASK_STATUS_LABELS[a.status], asked_on: a.askedOn, days_since_asked: a.status === "asked" ? a.daysSinceAsked : null, needs_follow_up: a.overdue })),
      warnings: c.warnings.map((w) => CUSTOMER_WARNING_LABELS[w]),
      link: c.companyId ? `/account?company=${c.companyId}` : "/customers",
    })),
    handed_to_cs_waiting_for_cs_deal: waiting.map((w) => ({ name: w.name, delivered_by: w.deliveryOwner, handed_to_cs: w.handedAt ? pacificDateKey(w.handedAt) : null, days_waiting: w.daysSinceHanded })),
  };
}

async function company(now: Date) {
  const { month, money: m, lifecycle, gaps, attention } = await loadCompany(now);
  return {
    month,
    definitions: "MRR is a deal's Amount (monthly fee). Live MRR: CS deals not Churned. Contracted not live: won new-business sales deals with no live customer yet. Net new: new business won this month + expansion (Deal type Existing business) − MRR of customers churned this month. Forecast and target are ACV.",
    live_mrr: m.liveMrr,
    live_customers: m.liveCustomers,
    live_customers_without_amount: m.liveWithoutAmount,
    contracted_not_live_mrr: m.contractedMrr,
    contracted_won_deals: m.contractedDeals,
    contracted_without_amount: m.contractedWithoutAmount,
    net_new_mrr_this_month: { new: m.netNew.newMrr, expansion: m.netNew.expansionMrr, churned: m.netNew.churnedMrr, net: m.netNew.net, new_deals: m.netNew.newDeals, expansion_deals: m.netNew.expansionDeals, churned_customers: m.netNew.churnedCustomers },
    forecast_acv_this_month: m.forecast,
    lifecycle: lifecycle.map((s) => ({ step: s.label, team: s.team, count: s.count, mrr: s.mrr })),
    won_without_onboarding_deal: gaps.wonWaiting.map((w) => ({ name: w.name, sold_by: w.owner, days_since_won: w.daysSinceWon })),
    handed_to_cs_without_cs_deal: gaps.handedWaiting.map((w) => ({ name: w.name, delivered_by: w.deliveryOwner, days_since_handed: w.daysSinceHanded })),
    needs_attention: attention.map((a) => ({ team: a.team, name: a.name, owner: a.owner, why: a.issues })),
    link: "/",
  };
}
