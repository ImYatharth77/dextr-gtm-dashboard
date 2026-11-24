import { describe, expect, it } from "vitest";
import type { LineForecast } from "@/lib/forecast/engine";
import { firstArrivals, type StageEvent } from "@/lib/metrics/stage-entries";
import { EMPTY_PLAN, type PlanLine } from "./plan";
import { demoCohorts, linesAgainstPlan, planByMonth } from "./shortfall";

const TODAY = "2026-11-24";
// Noon Pacific on each day, so the date doesn't shift.
const at = (day: string) => `${day}T20:00:00.000Z`;
const demo = (dealId: number, day: string, implied = false): StageEvent => ({ dealId, stage: "demo_held", at: at(day), implied });

describe("demoCohorts", () => {
  it("counts deals that first reached Demo Held 30 to 180 days ago, and which of them are won now", () => {
    const events: StageEvent[] = [
      demo(1, "2026-09-01"),
      demo(2, "2026-10-25"), // exactly 30 days ago: in
      demo(3, "2026-10-26"), // 29 days ago: too recent
      demo(4, "2026-05-28"), // 180 days ago: in
      demo(5, "2026-05-27"), // 181 days ago: too old
      demo(6, "2026-09-10", true), // skipped Demo Held on the way to Closed Won: still a demo
      demo(7, "2026-09-10"), // someone else's
      demo(1, "2026-10-30"), // came back to Demo Held later: the first time counts
      { dealId: 8, stage: "demo_scheduled", at: at("2026-09-10"), implied: false },
    ];
    const deals = new Map([
      [1, { ownerId: 10, stage: "closed_won" as const }],
      [2, { ownerId: 10, stage: "closed_lost" as const }],
      [3, { ownerId: 10, stage: "closed_won" as const }],
      [4, { ownerId: 10, stage: "negotiations" as const }],
      [5, { ownerId: 10, stage: "closed_won" as const }],
      [6, { ownerId: 10, stage: "closed_won" as const }],
      [7, { ownerId: 20, stage: "closed_won" as const }],
      [8, { ownerId: 10, stage: "closed_won" as const }],
    ]);
    const c = demoCohorts(firstArrivals(events), deals, TODAY);
    expect(c.get(10)).toEqual({ demos: 4, won: 2 });
    expect(c.get(20)).toEqual({ demos: 1, won: 1 });
  });
});

const line = (o: Partial<LineForecast>): LineForecast => ({ key: "x", name: "X", ownerIds: [], target: 0, avgArr: null, demoToClose: null, closed: 0, expected: 0, ceiling: 0, deals: 0, ...o });

describe("linesAgainstPlan", () => {
  it("uses the sellers' own rate with enough demos, the model's otherwise, and leaves an unhired seat on the model", () => {
    const cohorts = new Map([
      [1, { demos: 15, won: 3 }],
      [2, { demos: 10, won: 3 }], // together with 1: 25 demos, 6 won
      [3, { demos: 5, won: 1 }],
    ]);
    const [shared, solo, seat, met] = linesAgainstPlan(
      [
        line({ key: "channel", ownerIds: [1, 2], target: 24000, closed: 0, avgArr: 12000, demoToClose: 0.2 }),
        line({ key: "solo", ownerIds: [3], target: 32500, closed: 18000, expected: 25000, avgArr: 3600, demoToClose: 0.2 }),
        line({ key: "seat", ownerIds: [], target: 21125, avgArr: 3600, demoToClose: 0.2 }),
        line({ key: "met", ownerIds: [4], target: 10000, closed: 15000, avgArr: 3600, demoToClose: 0.2 }),
      ],
      cohorts,
      5,
    );
    expect(shared).toMatchObject({ short: 24000, customers: 2, rate: { from: "actual", rate: 6 / 25, demos: 25 }, demos: 9 });
    expect(solo).toMatchObject({ short: 14500, customers: 5, demos: 25, demosPerDay: 5, expected: 25000, rate: { from: "model", demos: 5 } });
    expect(seat).toMatchObject({ short: 21125, customers: 6, demos: 30, rate: { from: "model", demos: 0 } });
    expect(met).toMatchObject({ short: 0, customers: 0, demos: 0 });
  });
});

describe("planByMonth", () => {
  const months = (m: Record<string, number>): PlanLine => ({ key: "a", name: "A", segment: null, ownerIds: [1], startDate: null, avgArr: null, demoToClose: null, months: m });
  it("puts each month's closed won against the company target, leaving months to come open", () => {
    const plan = { ...EMPTY_PLAN, lines: [months({ "2026-09": 20000, "2026-10": 30000, "2026-11": 40000, "2026-12": 50000 }), { ...months({ "2026-11": 10000 }), key: "b" }] };
    const won = [
      { acv: 25000, closedOn: "2026-09-30" },
      { acv: 12000, closedOn: "2026-10-03" },
      { acv: 6000, closedOn: "2026-10-31" },
      { acv: 9000, closedOn: "2026-11-02" },
      { acv: 99000, closedOn: "2026-08-15" }, // before the plan
      { acv: 99000, closedOn: null },
    ];
    expect(planByMonth(plan, won, "2026-11")).toEqual([
      { month: "2026-09", target: 20000, closed: 25000, short: 0 },
      { month: "2026-10", target: 30000, closed: 18000, short: 12000 },
      { month: "2026-11", target: 50000, closed: 9000, short: 41000 },
      { month: "2026-12", target: 50000, closed: null, short: null },
    ]);
  });
});
