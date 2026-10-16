// Deal counts for Home: how many deals entered each stage in a period,
// credited to the deal owner. A deal that skips a stage (Qualified Opp
// straight to Demo Held) also counts as entering the stages it skipped, at
// the time it jumped, because every deal goes through every stage.

import { HUBSPOT_STAGE_KEYS, type StageKey } from "@/lib/forecast/engine";
import type { Range } from "@/lib/time/pacific";

// The order deals move through. Closed Lost is not part of the path.
export const PATH: StageKey[] = ["qualified_opp", "demo_scheduled", "demo_held", "negotiations", "contract_sent", "closed_won"];

export type StageEvent = {
  dealId: number;
  stage: StageKey;
  at: string;
  /** Added because the deal skipped this stage, not a real entry in HubSpot. */
  implied: boolean;
};

/**
 * Every time a deal entered a stage, including stages it skipped. A skipped
 * stage is only added if the deal had never entered it before.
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
    const reached = new Set<StageKey>();
    for (const e of entries) {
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

/**
 * Deals that entered each stage in the range, per owner. A deal counts once
 * per stage per period even if it entered that stage twice.
 */
export function countByOwner(
  events: StageEvent[],
  deals: Map<number, { ownerId: number | null; amountMonthly: number | null }>,
  range: Range,
  missingAmountMonthly: number,
): Map<number | null, DealCounts> {
  const seen = new Set<string>();
  const out = new Map<number | null, DealCounts>();
  const start = range.start.getTime();
  const end = range.end.getTime();
  for (const e of events) {
    const t = Date.parse(e.at);
    if (t < start || t >= end) continue;
    const key = `${e.dealId}:${e.stage}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const deal = deals.get(e.dealId);
    if (!deal) continue; // deleted deal
    const c = out.get(deal.ownerId) ?? out.set(deal.ownerId, zero()).get(deal.ownerId)!;
    if (e.stage === "qualified_opp") c.qualified++;
    else if (e.stage === "demo_scheduled") c.demosScheduled++;
    else if (e.stage === "demo_held") c.demosHeld++;
    else if (e.stage === "closed_won") {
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
