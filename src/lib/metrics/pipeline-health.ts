// The spec's "Pipeline and revenue" metrics not covered by the forecast:
// win rate, average contract value (single property vs group) and sales
// cycle. All-time, because the HubSpot history only starts in July 2026.

import { daysBetween } from "@/lib/forecast/engine";
import { pacificDateKey } from "@/lib/time/pacific";
import type { StageEvent } from "./stage-entries";

/** At or below this monthly fee a deal is one property; above it, a group. */
export const SINGLE_PROPERTY_MAX_MONTHLY = 300;

export type PipelineHealth = {
  /** Won ÷ (won + lost), among deals that reached Demo Held. Null with no closed deals. */
  winRate: number | null;
  won: number;
  lostAfterDemo: number;
  acv: {
    single: { count: number; average: number | null };
    group: { count: number; average: number | null };
    /** Closed Won deals with no Amount, left out of the averages. */
    noAmount: number;
  };
  /**
   * Median whole days from first really entering Demo Held to the last entry
   * into Closed Won. Deals that skipped Demo Held aren't included.
   */
  salesCycleDays: number | null;
  salesCycleDeals: number;
};

export function pipelineHealth(
  events: StageEvent[],
  deals: Map<number, { stage: string | null; amountMonthly: number | null }>,
): PipelineHealth {
  const firstEntry = new Map<string, string>(); // any entry, including skipped stages
  const firstRealDemo = new Map<number, string>();
  const lastWon = new Map<number, string>();
  const earlier = (a: string | undefined, b: string) => !a || Date.parse(b) < Date.parse(a);
  for (const e of events) {
    const k = `${e.dealId}:${e.stage}`;
    if (earlier(firstEntry.get(k), e.at)) firstEntry.set(k, e.at);
    if (e.stage === "demo_held" && !e.implied && earlier(firstRealDemo.get(e.dealId), e.at)) firstRealDemo.set(e.dealId, e.at);
    if (e.stage === "closed_won" && !e.implied) {
      const prev = lastWon.get(e.dealId);
      if (!prev || Date.parse(e.at) > Date.parse(prev)) lastWon.set(e.dealId, e.at);
    }
  }

  let won = 0;
  let lostAfterDemo = 0;
  const single: number[] = [];
  const group: number[] = [];
  let noAmount = 0;
  const cycles: number[] = [];

  for (const [id, d] of deals) {
    const reachedDemo = firstEntry.get(`${id}:demo_held`);
    if (d.stage === "closedwon") {
      won++;
      if (d.amountMonthly === null) noAmount++;
      else (d.amountMonthly <= SINGLE_PROPERTY_MAX_MONTHLY ? single : group).push(d.amountMonthly * 12);
      const demoAt = firstRealDemo.get(id);
      const wonAt = lastWon.get(id);
      if (demoAt && wonAt) cycles.push(daysBetween(pacificDateKey(demoAt), pacificDateKey(wonAt)));
    } else if (d.stage === "closedlost" && reachedDemo) {
      lostAfterDemo++;
    }
  }

  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  return {
    winRate: won + lostAfterDemo ? won / (won + lostAfterDemo) : null,
    won,
    lostAfterDemo,
    acv: { single: { count: single.length, average: avg(single) }, group: { count: group.length, average: avg(group) }, noAmount },
    salesCycleDays: median(cycles),
    salesCycleDeals: cycles.length,
  };
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
