import { describe, expect, it } from "vitest";
import { type Member } from "@/lib/forecast/engine";
import { EMPTY_PLAN, type PlanLine, type SalesPlan } from "@/lib/targets/plan";
import { daysLeft, firstQuarter, nextQuarter, parseQuarter, previousQuarter, quartersOfYear, quarterOf, repQuarter, zoneFor, type WonDeal } from "./engine";

const line = (key: string, ownerIds: number[], months: Record<string, number>): PlanLine => ({ key, name: key, segment: null, ownerIds, startDate: null, avgArr: null, demoToClose: null, months });
// Owner 1 has targets all quarter; owner 3 starts in November ("-" in October
// is a zero target, a month before the plan is none); 1 and 2 share a channel.
const s: SalesPlan = {
  ...EMPTY_PLAN,
  lines: [
    line("rep", [1], { "2026-09": 50000, "2026-10": 55000, "2026-11": 55000, "2026-12": 55000 }),
    line("late", [3], { "2026-11": 36000, "2026-12": 40000 }),
    line("channel", [1, 2], { "2026-10": 99000, "2026-11": 99000, "2026-12": 99000 }),
    line("enterprise", [4], { "2026-10": 0, "2026-11": 20000, "2026-12": 30000 }),
  ],
};
const rep: Member = { ownerId: 1, name: "Rep", role: "rep", rampStartMonth: "2026-04-01" };

describe("quarterOf", () => {
  it("maps dates to calendar quarters", () => {
    expect(quarterOf("2026-10-23")).toMatchObject({ key: "2026-Q4", months: ["2026-10", "2026-11", "2026-12"], start: "2026-10-01", end: "2026-12-31" });
    expect(quarterOf("2026-02-14")).toMatchObject({ key: "2026-Q1", end: "2026-03-31" });
    expect(quarterOf("2026-06-30").key).toBe("2026-Q2");
    expect(quarterOf("2026-07-01").end).toBe("2026-09-30");
  });
  it("steps back across a year", () => {
    expect(previousQuarter(quarterOf("2026-01-05")).key).toBe("2025-Q4");
    expect(previousQuarter(quarterOf("2026-05-05")).key).toBe("2026-Q1");
  });
});

describe("zoneFor", () => {
  it("puts each boundary in the higher zone", () => {
    expect([0, 0.2499, 0.25, 0.4999, 0.5, 0.7499, 0.75, 1.4].map(zoneFor)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
  });
});

describe("repQuarter", () => {
  const won: WonDeal[] = [
    { id: 1, ownerId: 1, acv: 30000, closedOn: "2026-10-03" },
    { id: 2, ownerId: 1, acv: 12000, closedOn: "2026-11-20" },
    { id: 3, ownerId: 2, acv: 99000, closedOn: "2026-10-03" }, // someone else's
    { id: 4, ownerId: 1, acv: 50000, closedOn: "2026-09-30" }, // last quarter
    { id: 5, ownerId: 1, acv: 50000, closedOn: null },
  ];

  it("adds the three monthly targets and the quarter's won ACV", () => {
    // The plan's own line only, not the channel the rep shares.
    const r = repQuarter(rep, won, quarterOf("2026-10-23"), s);
    expect(r.monthTargets).toEqual([55000, 55000, 55000]);
    expect(r.monthActuals).toEqual([30000, 12000, 0]);
    expect(r.target).toBe(165000);
    expect(r.actual).toBe(42000);
    expect(r.deals).toBe(2);
    expect(r.attainment).toBeCloseTo(42000 / 165000);
    expect(r.zone).toBe(2);
    expect(r.targetMissing).toBe(false);
  });

  it("gives a partial target to a seller whose plan starts mid-quarter, counting only those months", () => {
    const late = won.map((d) => (d.ownerId === 1 ? { ...d, ownerId: 3 } : d));
    const r = repQuarter({ ...rep, ownerId: 3 }, late, quarterOf("2026-10-23"), s);
    expect(r.monthTargets).toEqual([null, 36000, 40000]);
    expect(r.target).toBe(76000);
    expect(r.actual).toBe(12000); // the October deal is before the plan
    expect(r.monthActuals).toEqual([30000, 12000, 0]); // still shown in its month
  });

  it("leaves the zone blank when the plan gives no target", () => {
    for (const [m, plan] of [[{ ...rep, ownerId: 2 }, s], [rep, EMPTY_PLAN], [rep, { ...s, lines: [line("rep", [1], { "2027-01": 50000 })] }]] as [Member, SalesPlan][]) {
      const r = repQuarter(m, won, quarterOf("2026-10-23"), plan);
      expect(r).toMatchObject({ target: null, attainment: null, zone: null, targetMissing: true });
    }
  });

  it("a zero month (the model's \"-\") counts as a target month", () => {
    const r = repQuarter({ ...rep, ownerId: 4, role: "enterprise" }, [{ id: 9, ownerId: 4, acv: 50000, closedOn: "2026-10-10" }], quarterOf("2026-10-23"), s);
    expect(r.monthTargets).toEqual([0, 20000, 30000]);
    expect(r.target).toBe(50000);
    expect(r.zone).toBe(4);
  });
});

describe("daysLeft", () => {
  it("counts days after today to the quarter's end", () => {
    expect(daysLeft(quarterOf("2026-10-23"), "2026-10-23")).toBe(69);
    expect(daysLeft(quarterOf("2026-12-31"), "2026-12-31")).toBe(0);
  });
});

describe("moving between quarters and years", () => {
  it("steps forward across a year", () => {
    expect(nextQuarter(quarterOf("2026-11-05")).key).toBe("2027-Q1");
    expect(nextQuarter(quarterOf("2027-02-05")).key).toBe("2027-Q2");
  });

  it("reads quarter keys and refuses anything else", () => {
    expect(parseQuarter("2027-Q2")).toMatchObject({ key: "2027-Q2", months: ["2027-04", "2027-05", "2027-06"], end: "2027-06-30" });
    for (const bad of ["2027-Q5", "2027-q1", "Q1", "", null, undefined, "2027-Q1x"]) expect(parseQuarter(bad)).toBeNull();
  });

  it("lists a year's four quarters", () => {
    expect(quartersOfYear(2027).map((q) => q.key)).toEqual(["2027-Q1", "2027-Q2", "2027-Q3", "2027-Q4"]);
  });

  it("starts from the earliest ramp start, or today's quarter when nobody has one", () => {
    const team: Member[] = [rep, { ...rep, ownerId: 2, rampStartMonth: "2025-12-01" }, { ...rep, ownerId: 3, rampStartMonth: null }];
    expect(firstQuarter(team, "2026-10-23").key).toBe("2025-Q4");
    expect(firstQuarter([{ ...rep, rampStartMonth: null }], "2027-02-01").key).toBe("2027-Q1");
  });
});
