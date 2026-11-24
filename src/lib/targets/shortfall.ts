// How the month stands against the sales plan, line by line, and the plan
// month by month. Pure, tested in shortfall.test.ts.
//
// - Short is the target minus closed won ("closed is the fact"); expected
//   and ceiling are shown beside it but never reduce it.
// - What closes the gap: customers at the line's average ARR, and demos at
//   the line's demo-to-close rate (its sellers' own once they have enough
//   demos behind them, otherwise the model's).

import { daysBetween, type LineForecast, type StageKey } from "@/lib/forecast/engine";
import type { StageEvent } from "@/lib/metrics/stage-entries";
import { pacificDateKey } from "@/lib/time/pacific";
import { closeRate, companyTarget, gap, planMonths, type Gap, type SalesPlan } from "./plan";

/**
 * Demos old enough to have had a fair chance to close, and young enough to
 * reflect how the seller sells now: deals that first reached Demo Held
 * between 180 and 30 days ago.
 */
export const COHORT_DAYS = { from: 180, to: 30 };

export type Cohort = { demos: number; won: number };

/**
 * Each owner's recent demos and how many of those deals are now Closed Won.
 * `first` is firstArrivals() of the stage events; a deal that skipped Demo
 * Held on its way to Closed Won counts as a demo, as in Home's funnel.
 */
export function demoCohorts(first: Map<string, StageEvent>, deals: Map<number, { ownerId: number | null; stage: StageKey }>, today: string): Map<number, Cohort> {
  const out = new Map<number, Cohort>();
  for (const e of first.values()) {
    if (e.stage !== "demo_held") continue;
    const age = daysBetween(pacificDateKey(e.at), today);
    if (age < COHORT_DAYS.to || age > COHORT_DAYS.from) continue;
    const deal = deals.get(e.dealId);
    if (!deal || deal.ownerId === null) continue;
    const c = out.get(deal.ownerId) ?? out.set(deal.ownerId, { demos: 0, won: 0 }).get(deal.ownerId)!;
    c.demos++;
    if (deal.stage === "closed_won") c.won++;
  }
  return out;
}

export type LineGap = Gap & {
  key: string;
  name: string;
  ownerIds: number[];
  expected: number;
  ceiling: number;
};

/** Each plan line this month: how far short it is and what would close the gap. */
export function linesAgainstPlan(lines: LineForecast[], cohorts: Map<number, Cohort>, workingDaysLeft: number): LineGap[] {
  return lines.map((l) => {
    const own = l.ownerIds.reduce((s, id) => ({ demos: s.demos + (cohorts.get(id)?.demos ?? 0), won: s.won + (cohorts.get(id)?.won ?? 0) }), { demos: 0, won: 0 });
    const g = gap({ target: l.target, closed: l.closed, avgArr: l.avgArr, rate: closeRate(own, l.demoToClose), workingDaysLeft });
    return { ...g, key: l.key, name: l.name, ownerIds: l.ownerIds, expected: l.expected, ceiling: l.ceiling };
  });
}

export type PlanMonth = {
  month: string;
  target: number;
  /** Closed won ACV that month, any owner. Null for months still to come. */
  closed: number | null;
  /** Target minus closed, never below zero; null for months still to come. */
  short: number | null;
};

/**
 * The company's plan month by month, with what closed in each month so far.
 * Closed counts every owner's Closed Won deals by the month they closed, the
 * same measure as the forecast's Closed.
 */
export function planByMonth(plan: SalesPlan, won: { acv: number; closedOn: string | null }[], currentMonth: string): PlanMonth[] {
  const closedBy = new Map<string, number>();
  for (const d of won) if (d.closedOn) closedBy.set(d.closedOn.slice(0, 7), (closedBy.get(d.closedOn.slice(0, 7)) ?? 0) + d.acv);
  return planMonths(plan).map((month) => {
    const target = companyTarget(plan, month);
    if (month > currentMonth) return { month, target, closed: null, short: null };
    const closed = closedBy.get(month) ?? 0;
    return { month, target, closed, short: Math.max(0, target - closed) };
  });
}
