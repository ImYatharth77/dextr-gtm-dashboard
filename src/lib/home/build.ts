// Home's numbers, built from already-loaded data. Pure, so every rule is
// unit-tested (build.test.ts); lib/home/load.ts does the reading.

import type { DealCounts } from "@/lib/metrics/stage-entries";
import { FUNNEL_LABELS, type FunnelBaselines } from "@/lib/settings";

export type PeriodKey = "today" | "week" | "month" | "custom";

export type CallStats = { calls: number; connected: number; talk: number };

export type RepRow = DealCounts & {
  ownerId: number;
  name: string;
  calls: number | null; // null until Aircall is connected
  connected: number | null;
  talk: number | null; // seconds
};

export type Totals = DealCounts & { calls: number | null; connected: number | null; talk: number | null };

export type FunnelRow = { step: string; from: number | null; to: number | null; actual: number | null; baseline: number };

export type PeriodData = {
  label: string; // "today", "this week", "October to date"
  totals: Totals;
  /** The same stretch one period earlier, for the tiles' comparisons. */
  previous: { label: string; totals: Totals } | null;
  reps: RepRow[];
  funnel: FunnelRow[];
  /** Emails sent outside Dextr, per rep and enterprise seller. */
  emails: EmailRow[];
};

/** Emails sent outside Dextr, the outside people they went to, how many of those wrote back, and meeting invitations accepted. */
export type EmailStats = { sent: number; people: number; replied: number; accepted: number };
export type EmailRow = EmailStats & { ownerId: number; name: string; role: "rep" | "enterprise" };

export type RevenueRow = { name: string; ramp: string; target: number | null; closed: number; expected: number; ceiling: number };

const EMPTY: DealCounts = { qualified: 0, demosScheduled: 0, demosHeld: 0, closed: 0, acvClosed: 0 };

const ratio = (a: number | null, b: number | null) => (a === null || !b ? null : a / b);
const sum = (rows: RepRow[], key: "calls" | "connected" | "talk") => rows.reduce((s, r) => s + (r[key] ?? 0), 0);

/** One row per rep: their calls (from Aircall) and the deals they moved. */
export function repRows(
  reps: { ownerId: number; name: string; email: string | null }[],
  deals: Map<number | null, DealCounts>,
  calls: Map<string, CallStats> | null, // by lower-case email; null when Aircall isn't connected
): RepRow[] {
  return reps.map((r) => {
    const c = calls ? ((r.email && calls.get(r.email.toLowerCase())) || { calls: 0, connected: 0, talk: 0 }) : null;
    return { ownerId: r.ownerId, name: r.name, calls: c?.calls ?? null, connected: c?.connected ?? null, talk: c?.talk ?? null, ...(deals.get(r.ownerId) ?? EMPTY) };
  });
}

/**
 * One row per rep and enterprise seller: emails they sent to addresses
 * outside Dextr, how many different outside people those went to, how many
 * of them wrote back, and meeting invitations accepted. Someone with no
 * emails gets zeros.
 */
export function emailRows(people: { ownerId: number; name: string; role: "rep" | "enterprise" }[], stats: Map<number, EmailStats>): EmailRow[] {
  return people.map((p) => ({ ...p, ...(stats.get(p.ownerId) ?? { sent: 0, people: 0, replied: 0, accepted: 0 }) }));
}

/** Tiles: calls are reps only; deal numbers count everyone's deals. */
export function totals(rows: RepRow[], allDeals: DealCounts, aircallConnected: boolean): Totals {
  return {
    ...allDeals,
    calls: aircallConnected ? sum(rows, "calls") : null,
    connected: aircallConnected ? sum(rows, "connected") : null,
    talk: aircallConnected ? sum(rows, "talk") : null,
  };
}

/** The funnel for reps: how many reached each step, went on, and the rate. */
export function funnelRows(rows: RepRow[], aircallConnected: boolean, baselines: FunnelBaselines): FunnelRow[] {
  const calls = aircallConnected ? sum(rows, "calls") : null;
  const connected = aircallConnected ? sum(rows, "connected") : null;
  const t = rows.reduce((a, r) => ({ qualified: a.qualified + r.qualified, demosScheduled: a.demosScheduled + r.demosScheduled, demosHeld: a.demosHeld + r.demosHeld, closed: a.closed + r.closed }), { qualified: 0, demosScheduled: 0, demosHeld: 0, closed: 0 });
  const qualified = aircallConnected ? t.qualified : null;
  return [
    { step: FUNNEL_LABELS.attempted_to_connected, from: calls, to: connected, actual: ratio(connected, calls), baseline: baselines.attempted_to_connected },
    { step: FUNNEL_LABELS.connected_to_qualified, from: connected, to: qualified, actual: ratio(qualified, connected), baseline: baselines.connected_to_qualified },
    { step: FUNNEL_LABELS.qualified_to_demo, from: t.qualified, to: t.demosScheduled, actual: ratio(t.demosScheduled, t.qualified), baseline: baselines.qualified_to_demo },
    { step: FUNNEL_LABELS.demo_scheduled_to_held, from: t.demosScheduled, to: t.demosHeld, actual: ratio(t.demosHeld, t.demosScheduled), baseline: baselines.demo_scheduled_to_held },
    { step: FUNNEL_LABELS.demo_to_close, from: t.demosHeld, to: t.closed, actual: ratio(t.closed, t.demosHeld), baseline: baselines.demo_to_close },
  ];
}

/** What the comparison under each tile is against. */
export function previousLabel(key: PeriodKey, weekday: string, days: number): string {
  switch (key) {
    case "today":
      return `this time last ${weekday}`;
    case "week":
      return "this point last week";
    case "month":
      return "this point last month";
    case "custom":
      return `the ${days} day${days === 1 ? "" : "s"} before`;
  }
}

/** Home's revenue table: biggest target first. */
export function revenueRows(members: { name: string; rampMonth: number | null; role: string; target: number | null; closed: number; expected: number; ceiling: number }[]): RevenueRow[] {
  return [...members]
    .sort((a, b) => (b.target ?? 0) - (a.target ?? 0) || b.expected - a.expected)
    .map((m) => ({
      name: m.name,
      ramp: m.rampMonth ? `Month ${m.rampMonth}${m.role === "enterprise" ? ", enterprise" : ""}` : "Not started",
      target: m.target,
      closed: m.closed,
      expected: m.expected,
      ceiling: m.ceiling,
    }));
}
