// Deal counts for Home's funnel: how many deals reached each step in a period,
// credited to the deal owner. A deal that skips a stage (Qualified Opp
// straight to Demo Held) also counts as entering the stages it skipped, at
// the time it jumped, because every deal goes through every stage.

import { HUBSPOT_STAGE_KEYS, type StageKey } from "@/lib/forecast/engine";
import type { Range } from "@/lib/time/pacific";

// The order deals move through. Closed Lost is not part of the path.
export const PATH: StageKey[] = ["qualified_opp", "demo_scheduled", "demo_held", "negotiations", "contract_sent", "closed_won"];

/**
 * A stage the deal left within this long was only passed through (a rep
 * stepping a deal across the board to mark it lost, or fixing a slip), so it
 * doesn't count as the deal reaching that stage.
 */
export const PASS_THROUGH_MS = 5 * 60_000;

export type StageEvent = {
  dealId: number;
  stage: StageKey;
  at: string;
  /** Added because the deal skipped this stage, not a real entry in HubSpot. */
  implied: boolean;
};

/**
 * Every time a deal entered a stage, including stages it skipped. A skipped
 * stage is only added if the deal had never entered it before. Stages the
 * deal left within PASS_THROUGH_MS are left out; if it then landed further
 * along the path, those stages still count as skipped.
 */
export function stageEvents(history: { deal_id: number; stage_id: string; entered_at: string }[]): StageEvent[] {
  const byDeal = new Map<number, { stage: StageKey; at: string }[]>();
  for (const h of history) {
    const stage = HUBSPOT_STAGE_KEYS[h.stage_id];
    if (!stage) continue;
    (byDeal.get(h.deal_id) ?? byDeal.set(h.deal_id, []).get(h.deal_id)!).push({ stage, at: h.entered_at });
  }
  const out: StageEvent[] = [];
  for (const [dealId, entries] of byDeal) {
    entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const stayed = entries.filter((e, i) => i === entries.length - 1 || Date.parse(entries[i + 1].at) - Date.parse(e.at) >= PASS_THROUGH_MS);
    const reached = new Set<StageKey>();
    for (const e of stayed) {
      const idx = PATH.indexOf(e.stage);
      if (idx > 0) {
        for (let i = 0; i < idx; i++) {
          if (!reached.has(PATH[i])) {
            reached.add(PATH[i]);
            out.push({ dealId, stage: PATH[i], at: e.at, implied: true });
          }
        }
      }
      reached.add(e.stage);
      out.push({ dealId, stage: e.stage, at: e.at, implied: false });
    }
  }
  return out;
}

export type DealCounts = {
  qualified: number;
  demosScheduled: number;
  demosHeld: number;
  closed: number;
  /** ACV of deals that entered Closed Won in the period. */
  acvClosed: number;
};

const zero = (): DealCounts => ({ qualified: 0, demosScheduled: 0, demosHeld: 0, closed: 0, acvClosed: 0 });

// The funnel's steps, in order. A deal counted at one is counted at every
// step before it.
const FUNNEL_STEPS: StageKey[] = ["qualified_opp", "demo_scheduled", "demo_held", "closed_won"];

/** The first time each deal reached each stage, over its whole history. Keyed "dealId:stage". */
export function firstArrivals(events: StageEvent[]): Map<string, StageEvent> {
  const first = new Map<string, StageEvent>();
  for (const e of events) {
    const key = `${e.dealId}:${e.stage}`;
    const prev = first.get(key);
    if (!prev || Date.parse(e.at) < Date.parse(prev.at)) first.set(key, e);
  }
  return first;
}

/**
 * Deals per owner for each funnel step in the range, so the numbers always
 * narrow: Qualified ≥ Demo scheduled ≥ Demo held ≥ Closed (Yatharth, Oct 16).
 *
 * Each deal is counted once, at the furthest step it reached for the first
 * time in the range, and at every step before it. A deal booked for a demo
 * today that was qualified last week counts as a qualified opp today too.
 * Moving back and forward again adds nothing, and Negotiations or Contract
 * Sent alone don't count (they're not funnel steps).
 */
export function countByOwner(
  events: StageEvent[] | Map<string, StageEvent>, // the events, or firstArrivals() of them when counting several periods
  deals: Map<number, { ownerId: number | null; amountMonthly: number | null }>,
  range: Range,
  missingAmountMonthly: number,
): Map<number | null, DealCounts> {
  const first = events instanceof Map ? events : firstArrivals(events);
  // Each deal's furthest funnel step first reached in the range.
  const start = range.start.getTime();
  const end = range.end.getTime();
  const furthest = new Map<number, number>();
  for (const e of first.values()) {
    const t = Date.parse(e.at);
    const step = FUNNEL_STEPS.indexOf(e.stage);
    if (step < 0 || t < start || t >= end) continue;
    furthest.set(e.dealId, Math.max(furthest.get(e.dealId) ?? -1, step));
  }
  const out = new Map<number | null, DealCounts>();
  for (const [dealId, step] of furthest) {
    const deal = deals.get(dealId);
    if (!deal) continue; // deleted deal
    const c = out.get(deal.ownerId) ?? out.set(deal.ownerId, zero()).get(deal.ownerId)!;
    c.qualified++;
    if (step >= 1) c.demosScheduled++;
    if (step >= 2) c.demosHeld++;
    if (step >= 3) {
      c.closed++;
      c.acvClosed += (deal.amountMonthly ?? missingAmountMonthly) * 12;
    }
  }
  return out;
}

export function sumCounts(counts: Iterable<DealCounts>): DealCounts {
  const t = zero();
  for (const c of counts) {
    t.qualified += c.qualified;
    t.demosScheduled += c.demosScheduled;
    t.demosHeld += c.demosHeld;
    t.closed += c.closed;
    t.acvClosed += c.acvClosed;
  }
  return t;
}
