import { describe, expect, it } from "vitest";
import { median, pipelineHealth } from "./pipeline-health";
import { stageEvents } from "./stage-entries";

const H = (deal_id: number, stage_id: string, entered_at: string) => ({ deal_id, stage_id, entered_at });
const DS = "appointmentscheduled", DH = "qualifiedtobuy", NEG = "presentationscheduled", CW = "closedwon", CL = "closedlost";

describe("pipelineHealth", () => {
  const history = [
    // Won after a demo: Demo Held Oct 1, won Oct 11 (10 days), $300/mo single property.
    H(1, DH, "2026-10-01T17:00:00Z"), H(1, CW, "2026-10-11T17:00:00Z"),
    // Won after a demo: 20 days, $600/mo group.
    H(2, DH, "2026-09-20T17:00:00Z"), H(2, CW, "2026-10-10T17:00:00Z"),
    // Created straight at Closed Won: counts as a win after a demo, but not in the sales cycle. No Amount.
    H(3, CW, "2026-10-12T17:00:00Z"),
    // Lost after a demo.
    H(4, DH, "2026-09-01T17:00:00Z"), H(4, CL, "2026-09-20T17:00:00Z"),
    // Lost before any demo: not in the win rate.
    H(5, DS, "2026-09-01T17:00:00Z"), H(5, CL, "2026-09-05T17:00:00Z"),
  ];
  const deals = new Map([
    [1, { stage: "closedwon", amountMonthly: 300 }],
    [2, { stage: "closedwon", amountMonthly: 600 }],
    [3, { stage: "closedwon", amountMonthly: null }],
    [4, { stage: "closedlost", amountMonthly: 300 }],
    [5, { stage: "closedlost", amountMonthly: 300 }],
  ]);
  const h = pipelineHealth(stageEvents(history), deals);

  it("win rate is won ÷ deals that reached Demo Held and closed", () => {
    expect(h.won).toBe(3);
    expect(h.lostAfterDemo).toBe(1);
    expect(h.winRate).toBe(0.75);
  });

  it("splits average ACV at $300/mo and leaves out deals with no Amount", () => {
    expect(h.acv.single).toEqual({ count: 1, average: 3600 });
    expect(h.acv.group).toEqual({ count: 1, average: 7200 });
    expect(h.acv.noAmount).toBe(1);
  });

  it("sales cycle is the median of real Demo Held to Closed Won, in Pacific days", () => {
    expect(h.salesCycleDeals).toBe(2);
    expect(h.salesCycleDays).toBe(15); // 10 and 20; the deal that skipped Demo Held is left out
  });

  it("uses the last Closed Won date when a deal was reopened and won again", () => {
    const reopened = stageEvents([H(9, DH, "2026-10-01T17:00:00Z"), H(9, CW, "2026-10-03T17:00:00Z"), H(9, NEG, "2026-10-04T17:00:00Z"), H(9, CW, "2026-10-11T17:00:00Z")]);
    const r = pipelineHealth(reopened, new Map([[9, { stage: "closedwon", amountMonthly: 300 }]]));
    expect(r.salesCycleDays).toBe(10);
  });

  it("nothing closed: no win rate or cycle", () => {
    const empty = pipelineHealth([], new Map());
    expect(empty.winRate).toBeNull();
    expect(empty.salesCycleDays).toBeNull();
  });
});

describe("median", () => {
  it("odd and even counts", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});
