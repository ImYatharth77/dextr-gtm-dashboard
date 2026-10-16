import { describe, expect, it } from "vitest";
import { periodRange } from "@/lib/time/pacific";
import { countByOwner, stageEvents, sumCounts } from "./stage-entries";

const H = (deal_id: number, stage_id: string, entered_at: string) => ({ deal_id, stage_id, entered_at });
const QO = "4231457510", DS = "appointmentscheduled", DH = "qualifiedtobuy", NEG = "presentationscheduled", CW = "closedwon", CL = "closedlost";

describe("stageEvents", () => {
  it("adds skipped stages at the time of the jump", () => {
    const ev = stageEvents([H(1, QO, "2026-10-01T17:00:00Z"), H(1, DH, "2026-10-05T17:00:00Z")]);
    expect(ev.map((e) => [e.stage, e.at])).toEqual([
      ["qualified_opp", "2026-10-01T17:00:00Z"],
      ["demo_scheduled", "2026-10-05T17:00:00Z"],
      ["demo_held", "2026-10-05T17:00:00Z"],
    ]);
  });

  it("a deal created straight at Closed Won counts as every stage", () => {
    const ev = stageEvents([H(2, CW, "2026-10-12T17:00:00Z")]);
    expect(ev.map((e) => e.stage)).toEqual(["qualified_opp", "demo_scheduled", "demo_held", "negotiations", "contract_sent", "closed_won"]);
  });

  it("doesn't re-add stages already passed when a deal moves back and forward", () => {
    const ev = stageEvents([H(3, QO, "2026-10-01T17:00:00Z"), H(3, DS, "2026-10-02T17:00:00Z"), H(3, QO, "2026-10-03T17:00:00Z"), H(3, DH, "2026-10-04T17:00:00Z")]);
    expect(ev.filter((e) => e.stage === "demo_scheduled")).toHaveLength(1);
  });

  it("stages passed through within 5 minutes on the way to Closed Lost don't count (Rose Hill Inn, Oct 16)", () => {
    const ev = stageEvents([
      H(5, QO, "2026-10-01T20:46:03Z"),
      H(5, DS, "2026-10-13T01:35:24Z"),
      H(5, DH, "2026-10-16T13:14:04Z"),
      H(5, NEG, "2026-10-16T13:14:07Z"),
      H(5, CL, "2026-10-16T13:14:11Z"),
    ]);
    expect(ev.map((e) => e.stage)).toEqual(["qualified_opp", "demo_scheduled", "closed_lost"]);
  });

  it("stages passed through on the way forward still count as skipped", () => {
    const ev = stageEvents([H(6, DS, "2026-10-01T17:00:00Z"), H(6, DH, "2026-10-02T17:00:00Z"), H(6, NEG, "2026-10-02T17:00:30Z")]);
    expect(ev.filter((e) => e.stage === "demo_held")).toEqual([{ dealId: 6, stage: "demo_held", at: "2026-10-02T17:00:30Z", implied: true }]);
  });

  it("a stage kept for 5 minutes or more counts; a slip fixed within 5 minutes doesn't", () => {
    expect(stageEvents([H(7, DS, "2026-10-01T17:00:00Z"), H(7, CL, "2026-10-01T17:05:00Z")]).map((e) => e.stage)).toEqual(["qualified_opp", "demo_scheduled", "closed_lost"]);
    expect(stageEvents([H(8, QO, "2026-10-01T17:00:00Z"), H(8, DH, "2026-10-02T17:00:00Z"), H(8, QO, "2026-10-02T17:02:00Z")]).map((e) => e.stage)).toEqual(["qualified_opp", "qualified_opp"]);
  });

  it("Closed Lost adds nothing", () => {
    expect(stageEvents([H(4, CL, "2026-10-01T17:00:00Z")]).map((e) => e.stage)).toEqual(["closed_lost"]);
  });
});

describe("countByOwner", () => {
  const deals = new Map([
    [1, { ownerId: 10, amountMonthly: 300 }],
    [2, { ownerId: 10, amountMonthly: null }],
    [3, { ownerId: 20, amountMonthly: 500 }],
  ]);
  const events = stageEvents([
    H(1, QO, "2026-10-01T17:00:00Z"),
    H(1, DH, "2026-10-14T17:00:00Z"),
    H(1, CW, "2026-10-15T17:00:00Z"),
    H(2, CW, "2026-10-16T08:00:00Z"), // Oct 16, 1 AM Pacific
    H(3, DS, "2026-09-30T17:00:00Z"),
    H(3, DH, "2026-10-01T06:59:00Z"), // still Sep 30 in Pacific
  ]);

  it("this month (Pacific) per owner, with ACV closed using the $300 default", () => {
    const m = countByOwner(events, deals, periodRange("month", new Date("2026-10-16T17:00:00Z")), 300);
    expect(m.get(10)).toEqual({ qualified: 2, demosScheduled: 2, demosHeld: 2, closed: 2, acvClosed: 3600 + 3600 });
    expect(m.get(20)).toBeUndefined();
  });

  it("uses Pacific day boundaries for today", () => {
    const today = countByOwner(events, deals, periodRange("today", new Date("2026-10-16T17:00:00Z")), 300);
    expect(today.get(10)?.closed).toBe(1);
    expect(sumCounts(today.values()).qualified).toBe(1);
  });

  it("counts a deal once per stage in a period even if it re-enters", () => {
    const again = stageEvents([H(1, DH, "2026-10-02T17:00:00Z"), H(1, NEG, "2026-10-03T17:00:00Z"), H(1, DH, "2026-10-04T17:00:00Z")]);
    const m = countByOwner(again, deals, periodRange("month", new Date("2026-10-16T17:00:00Z")), 300);
    expect(m.get(10)?.demosHeld).toBe(1);
  });

  it("moving back and forward again on the same day doesn't count as new entries", () => {
    // In Demo Held since Oct 10, moved back to Demo Scheduled and forward to Demo Held today.
    const ev = stageEvents([H(1, DS, "2026-10-05T17:00:00Z"), H(1, DH, "2026-10-10T17:00:00Z"), H(1, DS, "2026-10-16T17:00:00Z"), H(1, DH, "2026-10-16T17:05:00Z")]);
    const today = countByOwner(ev, deals, periodRange("today", new Date("2026-10-16T18:00:00Z")), 300);
    expect(today.size).toBe(0);
    const month = countByOwner(ev, deals, periodRange("month", new Date("2026-10-16T18:00:00Z")), 300);
    expect(month.get(10)).toMatchObject({ demosScheduled: 1, demosHeld: 1 });
  });

  it("a move back in a later period doesn't count in that period", () => {
    // Reached Demo Held in September, moved back and forward in October.
    const ev = stageEvents([H(1, DH, "2026-09-10T17:00:00Z"), H(1, DS, "2026-10-02T17:00:00Z"), H(1, DH, "2026-10-03T17:00:00Z")]);
    expect(countByOwner(ev, deals, periodRange("month", new Date("2026-10-16T17:00:00Z")), 300).size).toBe(0);
  });

  it("a deal reopened and won again counts as closed only the first time", () => {
    const ev = stageEvents([H(1, CW, "2026-09-20T17:00:00Z"), H(1, NEG, "2026-10-02T17:00:00Z"), H(1, CW, "2026-10-05T17:00:00Z")]);
    const m = countByOwner(ev, deals, periodRange("month", new Date("2026-10-16T17:00:00Z")), 300);
    expect(m.get(10)?.closed ?? 0).toBe(0);
  });

  it("a lost deal brought back to an earlier stage isn't new", () => {
    const ev = stageEvents([H(1, DS, "2026-09-20T17:00:00Z"), H(1, CL, "2026-09-25T17:00:00Z"), H(1, DS, "2026-10-05T17:00:00Z")]);
    expect(countByOwner(ev, deals, periodRange("month", new Date("2026-10-16T17:00:00Z")), 300).size).toBe(0);
  });

  it("Demo Scheduled, Demo Held, back to Demo Scheduled in one month is one demo scheduled for the rep", () => {
    const ev = stageEvents([H(1, QO, "2026-10-01T17:00:00Z"), H(1, DS, "2026-10-02T17:00:00Z"), H(1, DH, "2026-10-06T17:00:00Z"), H(1, DS, "2026-10-08T17:00:00Z"), H(2, DS, "2026-10-09T17:00:00Z")]);
    const m = countByOwner(ev, deals, periodRange("month", new Date("2026-10-16T17:00:00Z")), 300);
    expect(m.get(10)).toMatchObject({ demosScheduled: 2, demosHeld: 1 }); // deals 1 and 2, each once
  });

  describe("the funnel always narrows", () => {
    const day = periodRange("today", new Date("2026-10-16T18:00:00Z"));
    it("1 deal qualified today and 2 booked today that were qualified earlier: 3 qualified, 2 demos scheduled", () => {
      const ev = stageEvents([
        H(1, QO, "2026-10-16T16:00:00Z"),
        H(2, QO, "2026-10-10T16:00:00Z"), H(2, DS, "2026-10-16T16:30:00Z"),
        H(3, QO, "2026-10-12T16:00:00Z"), H(3, DS, "2026-10-16T17:00:00Z"),
      ]);
      expect(sumCounts(countByOwner(ev, new Map([[1, { ownerId: 10, amountMonthly: 300 }], [2, { ownerId: 10, amountMonthly: 300 }], [3, { ownerId: 10, amountMonthly: 300 }]]), day, 300).values())).toMatchObject({ qualified: 3, demosScheduled: 2, demosHeld: 0 });
    });

    it("a deal that had its demo last week and closes today counts at every step today", () => {
      const ev = stageEvents([H(1, DS, "2026-10-05T16:00:00Z"), H(1, DH, "2026-10-08T16:00:00Z"), H(1, CW, "2026-10-16T16:00:00Z")]);
      expect(countByOwner(ev, deals, day, 300).get(10)).toEqual({ qualified: 1, demosScheduled: 1, demosHeld: 1, closed: 1, acvClosed: 3600 });
    });

    it("moving into Negotiations alone isn't a funnel step", () => {
      const ev = stageEvents([H(1, DH, "2026-10-05T16:00:00Z"), H(1, NEG, "2026-10-16T16:00:00Z")]);
      expect(countByOwner(ev, deals, day, 300).size).toBe(0);
    });

    it("never shows more at a later step than an earlier one, on any mix of moves", () => {
      const stages = [QO, DS, DH, NEG, CW, CL];
      let seed = 7;
      const rand = (n: number) => ((seed = (seed * 9301 + 49297) % 233280), Math.floor((seed / 233280) * n));
      const history = Array.from({ length: 400 }, () => H(1 + rand(60), stages[rand(stages.length)], new Date(Date.UTC(2026, 9, 1 + rand(16), rand(24))).toISOString()));
      const many = new Map(Array.from({ length: 60 }, (_, i) => [i + 1, { ownerId: 10 + (i % 3), amountMonthly: 300 }] as const));
      for (const period of ["today", "week", "month"] as const) {
        for (const c of countByOwner(stageEvents(history), many, periodRange(period, new Date("2026-10-16T18:00:00Z")), 300).values()) {
          expect(c.qualified).toBeGreaterThanOrEqual(c.demosScheduled);
          expect(c.demosScheduled).toBeGreaterThanOrEqual(c.demosHeld);
          expect(c.demosHeld).toBeGreaterThanOrEqual(c.closed);
        }
      }
    });
  });

  it("ignores deals that no longer exist", () => {
    const m = countByOwner(stageEvents([H(99, CW, "2026-10-10T17:00:00Z")]), deals, periodRange("month", new Date("2026-10-16T17:00:00Z")), 300);
    expect(m.size).toBe(0);
  });
});
