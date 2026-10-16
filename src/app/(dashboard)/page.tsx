import { Suspense } from "react";
import { loadForecastView } from "@/lib/forecast/load";
import { dateSpan, monthName } from "@/lib/format";
import { countByOwner, stageEvents, sumCounts, type DealCounts } from "@/lib/metrics/stage-entries";
import { loadFunnelBaselines } from "@/lib/settings";
import { readAll } from "@/lib/read-all";
import { createClient } from "@/lib/supabase/server";
import { customRange, pacificDateKey, periodRange, workingDaysWindowStart, type Range } from "@/lib/time/pacific";
import { HomeView, type PeriodData, type PeriodKey, type RevenueRow } from "./home-view";
import { Loading } from "@/components/loading";

const GMAIL_WINDOW_DAYS = 3;

type Search = Promise<{ from?: string; to?: string }>;

async function Home({ searchParams }: { searchParams: Search }) {
  const db = await createClient();
  const now = new Date();
  const { from, to } = await searchParams;
  const custom = customRange(from, to);
  const ranges: Partial<Record<PeriodKey, Range>> & Record<"today" | "week" | "month", Range> = {
    today: periodRange("today", now),
    week: periodRange("week", now),
    month: periodRange("month", now),
  };
  if (custom) ranges.custom = custom;

  const [view, funnel, history, deals, aircallAny, emails] = await Promise.all([
    loadForecastView(db, now),
    loadFunnelBaselines(db),
    (async () => {
      const out: { deal_id: number; stage_id: string; entered_at: string }[] = [];
      for (let f = 0; ; f += 1000) {
        const { data, error } = await db.from("hubspot_deal_stage_history").select("deal_id, stage_id, entered_at").order("deal_id").order("entered_at").order("stage_id").range(f, f + 999);
        if (error) throw new Error(`Couldn't read stage history: ${error.message}`);
        out.push(...data);
        if (data.length < 1000) return out;
      }
    })(),
    readAll<{ id: number; owner_id: number | null; amount: number | null; stage_id: string | null }>(db, "hubspot_deals", "id, owner_id, amount, stage_id", ["id"], [["archived", false]]),
    db.from("aircall_calls").select("id").limit(1),
    db.rpc("emails_logged_since", { p_since: workingDaysWindowStart(GMAIL_WINDOW_DAYS, now).toISOString() }),
  ]);
  if (emails.error) throw new Error(`Couldn't count logged emails: ${emails.error.message}`);

  const owners = view.owners;
  const reps = [...owners.entries()].filter(([, o]) => o.role === "rep");
  const repEmail = new Map<number, string | null>();
  {
    const { data } = await db.from("team_members").select("hubspot_owner_id, email").eq("role", "rep");
    for (const r of data ?? []) repEmail.set(r.hubspot_owner_id, r.email);
  }
  const dealInfo = new Map(deals.map((d) => [d.id, { ownerId: d.owner_id, amountMonthly: d.amount }]));
  const events = stageEvents(history);
  const aircallConnected = !aircallAny.error && (aircallAny.data?.length ?? 0) > 0;

  // Outbound calls per rep in a range, how many were answered and their talk
  // time, added up in the database (no 1,000-row limit). Every answered call
  // counts as connected. talk is null until the call-time SQL has been run.
  type CallStats = { calls: number; connected: number; talk: number | null };
  async function calls(range: Range) {
    const out = new Map<number, CallStats>();
    if (!aircallConnected) return out;
    const { data, error } = await db.rpc("aircall_call_stats", { p_start: range.start.toISOString(), p_end: range.end.toISOString() });
    if (!error) {
      const byEmail = new Map((data as { user_email: string; calls: number; connected: number; talk_s: number }[]).map((r) => [r.user_email, r]));
      for (const [id] of reps) {
        const r = byEmail.get(repEmail.get(id)?.toLowerCase() ?? "");
        out.set(id, { calls: Number(r?.calls ?? 0), connected: Number(r?.connected ?? 0), talk: Number(r?.talk_s ?? 0) });
      }
      return out;
    }
    // The function isn't there yet: count calls the slower way, without talk time.
    await Promise.all(
      reps.map(async ([id]) => {
        const email = repEmail.get(id)?.toLowerCase();
        if (!email) return out.set(id, { calls: 0, connected: 0, talk: null });
        const base = () =>
          db.from("aircall_calls").select("id", { count: "exact", head: true }).eq("direction", "outbound").eq("user_email", email).gte("started_at", range.start.toISOString()).lt("started_at", range.end.toISOString());
        const [all, answered] = await Promise.all([base(), base().not("answered_at", "is", null)]);
        out.set(id, { calls: all.count ?? 0, connected: answered.count ?? 0, talk: null });
      }),
    );
    return out;
  }

  const month = view.forecast.month;
  const periods = {} as Partial<Record<PeriodKey, PeriodData>>;
  const keys: PeriodKey[] = custom ? ["today", "week", "month", "custom"] : ["today", "week", "month"];
  await Promise.all(keys.map(async (key) => {
    const range = ranges[key]!;
    const byOwner = countByOwner(events, dealInfo, range, view.settings.missingAmountMonthly);
    const callCounts = await calls(range);
    const empty: DealCounts = { qualified: 0, demosScheduled: 0, demosHeld: 0, closed: 0, acvClosed: 0 };
    const repRows = reps.map(([id, o]) => {
      const c = byOwner.get(id) ?? empty;
      const k = callCounts.get(id);
      return { ownerId: id, name: o.name, calls: aircallConnected ? (k?.calls ?? 0) : null, connected: aircallConnected ? (k?.connected ?? 0) : null, talk: aircallConnected ? (k?.talk ?? null) : null, ...c };
    });
    const total = sumCounts(byOwner.values());
    const repTotal = sumCounts(repRows);
    const callsTotal = aircallConnected ? repRows.reduce((s, r) => s + (r.calls ?? 0), 0) : null;
    const connectedTotal = aircallConnected ? repRows.reduce((s, r) => s + (r.connected ?? 0), 0) : null;
    const talkTotal = repRows.some((r) => r.talk !== null) ? repRows.reduce((s, r) => s + (r.talk ?? 0), 0) : null;
    const ratio = (a: number | null, b: number | null) => (a === null || !b ? null : a / b);
    periods[key] = {
      label: key === "today" ? "today" : key === "week" ? "this week" : key === "month" ? `${monthName(month)} to date` : dateSpan(from!, to!),
      totals: { calls: callsTotal, connected: connectedTotal, talk: talkTotal, ...total },
      reps: repRows,
      // Each step: how many reached it, how many of those went on, and the rate.
      funnel: [
        { step: "Attempted to connected", from: callsTotal, to: connectedTotal, actual: ratio(connectedTotal, callsTotal), baseline: funnel.attempted_to_connected },
        { step: "Connected to qualified", from: connectedTotal, to: aircallConnected ? repTotal.qualified : null, actual: ratio(aircallConnected ? repTotal.qualified : null, connectedTotal), baseline: funnel.connected_to_qualified },
        { step: "Qualified to demo booked", from: repTotal.qualified, to: repTotal.demosScheduled, actual: ratio(repTotal.demosScheduled, repTotal.qualified), baseline: funnel.qualified_to_demo },
        { step: "Demo booked to demo held", from: repTotal.demosScheduled, to: repTotal.demosHeld, actual: ratio(repTotal.demosHeld, repTotal.demosScheduled), baseline: funnel.demo_scheduled_to_held },
        { step: "Demo held to closed", from: repTotal.demosHeld, to: repTotal.closed, actual: ratio(repTotal.closed, repTotal.demosHeld), baseline: funnel.demo_to_close },
      ],
    };
  }));

  // Data check: people with open deals but no emails logged, and calls missing from HubSpot today.
  const openBy = new Map<number, number>();
  for (const d of deals) if (d.owner_id && d.stage_id !== "closedwon" && d.stage_id !== "closedlost") openBy.set(d.owner_id, (openBy.get(d.owner_id) ?? 0) + 1);
  const emailsBy = new Map(((emails.data ?? []) as { owner_id: number; emails: number }[]).map((e) => [e.owner_id, e.emails]));
  const noEmail = [...owners.entries()].filter(([id, o]) => o.role !== "excluded" && (openBy.get(id) ?? 0) > 0 && !emailsBy.get(id)).map(([, o]) => o.displayName);
  const dataCheck: string[] = [];
  if (aircallConnected) {
    const todayCalls = await calls(ranges.today);
    const gaps = await Promise.all(
      reps.map(async ([id, o]) => {
        const { count } = await db.from("hubspot_activities").select("id", { count: "exact", head: true }).eq("type", "call").eq("direction", "OUTBOUND").eq("archived", false).is("duplicate_of", null).eq("owner_id", id).gte("occurred_at", ranges.today.start.toISOString()).lt("occurred_at", ranges.today.end.toISOString());
        return { name: o.displayName, gap: Math.max(0, (todayCalls.get(id)?.calls ?? 0) - (count ?? 0)) };
      }),
    );
    const missing = gaps.filter((g) => g.gap > 0).map((g) => `${g.name} ${g.gap}`);
    const missingTotal = gaps.reduce((s, g) => s + g.gap, 0);
    if (missingTotal) dataCheck.push(`${missingTotal} calls today are in Aircall but missing from HubSpot (${missing.join(", ")}).`);
  }
  if (noEmail.length) {
    dataCheck.push(`${noEmail.join(", ")} ${noEmail.length === 1 ? "has" : "have"} open deals but no emails logged in HubSpot in the last ${GMAIL_WINDOW_DAYS} working days.`);
  }

  const f = view.forecast;
  const revenue: RevenueRow[] = [...f.members]
    .sort((a, b) => (b.target ?? 0) - (a.target ?? 0) || b.expected - a.expected)
    .map((m) => ({
      name: m.name,
      ramp: m.rampMonth ? `Month ${m.rampMonth}${m.role === "enterprise" ? ", enterprise" : ""}` : "Not started",
      target: m.target,
      closed: m.closed,
      expected: m.expected,
      ceiling: m.ceiling,
    }));

  return (
    <HomeView
      key={custom ? `${from}|${to}` : "presets"}
      today={pacificDateKey(now)}
      periods={periods}
      custom={custom ? { from: from!, to: to! } : null}
      customInvalid={Boolean(from || to) && !custom}
      monthName={monthName(month)}
      aircallConnected={aircallConnected}
      dataCheck={dataCheck}
      revenue={revenue}
      company={{ target: f.company.target, closed: f.company.closed, expected: f.company.expected }}
    />
  );
}

export default function HomePage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Loading label="Loading the team's numbers" lines={6} />}>
      <Home searchParams={searchParams} />
    </Suspense>
  );
}
