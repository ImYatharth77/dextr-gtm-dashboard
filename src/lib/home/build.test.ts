import { describe, expect, it } from "vitest";
import { countByOwner, firstArrivals, stageEvents, sumCounts, type DealCounts } from "@/lib/metrics/stage-entries";
import { DEFAULT_FUNNEL } from "@/lib/settings";
import { periodRange, previousRange } from "@/lib/time/pacific";
import { emailRows, funnelRows, previousLabel, repRows, revenueRows, totals } from "./build";

const counts = (c: Partial<DealCounts>): DealCounts => ({ qualified: 0, demosScheduled: 0, demosHeld: 0, closed: 0, acvClosed: 0, ...c });
const reps = [
  { ownerId: 1, name: "Rep One", email: "one@dextr.ai" },
  { ownerId: 2, name: "Rep Two", email: "Two@Dextr.ai" },
];

describe("repRows", () => {
  it("matches calls by lower-case email and gives reps with no calls zeros", () => {
    const rows = repRows(reps, new Map([[1, counts({ qualified: 3 })]]), new Map([["two@dextr.ai", { calls: 10, connected: 4, talk: 600 }]]));
    expect(rows[0]).toMatchObject({ name: "Rep One", calls: 0, connected: 0, talk: 0, qualified: 3 });
    expect(rows[1]).toMatchObject({ name: "Rep Two", calls: 10, connected: 4, talk: 600, qualified: 0 });
  });

  it("leaves calls empty, not zero, until Aircall is connected", () => {
    const [row] = repRows(reps, new Map(), null);
    expect(row.calls).toBeNull();
    expect(row.connected).toBeNull();
    expect(row.talk).toBeNull();
  });

  it("a rep with no email gets zero calls rather than someone else's", () => {
    const [row] = repRows([{ ownerId: 3, name: "No Email", email: null }], new Map(), new Map([["", { calls: 99, connected: 0, talk: 0 }]]));
    expect(row.calls).toBe(0);
  });
});

describe("totals", () => {
  it("adds up reps' calls but counts everyone's deals", () => {
    const rows = repRows(reps, new Map([[1, counts({ qualified: 2 })]]), new Map([["one@dextr.ai", { calls: 5, connected: 2, talk: 60 }], ["two@dextr.ai", { calls: 7, connected: 3, talk: 30 }]]));
    const all = counts({ qualified: 9, closed: 1, acvClosed: 12_000 }); // includes a non-rep's deals
    expect(totals(rows, all, true)).toEqual({ ...all, calls: 12, connected: 5, talk: 90 });
  });

  it("has no call numbers without Aircall", () => {
    expect(totals([], counts({}), false)).toMatchObject({ calls: null, connected: null, talk: null });
  });
});

describe("funnelRows", () => {
  const rows = repRows(reps, new Map([[1, counts({ qualified: 10, demosScheduled: 5, demosHeld: 4, closed: 1 })]]), new Map([["one@dextr.ai", { calls: 200, connected: 100, talk: 0 }]]));

  it("each step runs from the last step's count, with its rate and baseline", () => {
    const f = funnelRows(rows, true, DEFAULT_FUNNEL);
    expect(f.map((r) => [r.from, r.to])).toEqual([
      [200, 100],
      [100, 10],
      [10, 5],
      [5, 4],
      [4, 1],
    ]);
    expect(f[0].actual).toBe(0.5);
    expect(f[4].actual).toBe(0.25);
    expect(f[0].baseline).toBe(DEFAULT_FUNNEL.attempted_to_connected);
  });

  it("no rate when nothing reached the step, and the call steps are blank without Aircall", () => {
    const empty = funnelRows(repRows(reps, new Map(), new Map()), true, DEFAULT_FUNNEL);
    expect(empty.every((r) => r.actual === null)).toBe(true);
    const noAircall = funnelRows(rows, false, DEFAULT_FUNNEL);
    expect(noAircall[0]).toMatchObject({ from: null, to: null, actual: null });
    expect(noAircall[1]).toMatchObject({ from: null, to: null, actual: null });
    expect(noAircall[2]).toMatchObject({ from: 10, to: 5, actual: 0.5 });
  });
});

describe("previous period comparison", () => {
  it("names what each period is compared with", () => {
    expect(previousLabel("today", "Tuesday", 1)).toBe("this time last Tuesday");
    expect(previousLabel("week", "Tuesday", 7)).toBe("this point last week");
    expect(previousLabel("month", "Tuesday", 31)).toBe("this point last month");
    expect(previousLabel("custom", "Tuesday", 1)).toBe("the 1 day before");
    expect(previousLabel("custom", "Tuesday", 6)).toBe("the 6 days before");
  });

  it("counts deals in the earlier stretch only, with the same funnel rule", () => {
    const now = new Date("2026-10-20T19:30:00Z"); // Tue Oct 20, 12:30 PM Pacific
    const range = periodRange("week", now);
    const prev = previousRange("week", range, now); // Sun Oct 11 to Tue Oct 13, 12:30 PM
    const history = [
      { deal_id: 1, stage_id: "4231457510", entered_at: "2026-10-12T18:00:00Z" }, // last week, in the comparison
      { deal_id: 1, stage_id: "appointmentscheduled", entered_at: "2026-10-19T18:00:00Z" }, // this week
      { deal_id: 2, stage_id: "4231457510", entered_at: "2026-10-14T18:00:00Z" }, // last week, after "this point"
    ];
    const first = firstArrivals(stageEvents(history));
    const deals = new Map([
      [1, { ownerId: 1, amountMonthly: 100 }],
      [2, { ownerId: 1, amountMonthly: 100 }],
    ]);
    const thisWeek = sumCounts(countByOwner(first, deals, range, 0).values());
    const lastWeek = sumCounts(countByOwner(first, deals, prev, 0).values());
    expect(thisWeek).toMatchObject({ qualified: 1, demosScheduled: 1 }); // deal 1, booked this week, counts as qualified too
    expect(lastWeek).toMatchObject({ qualified: 1, demosScheduled: 0 }); // deal 1 only; deal 2 came later in the week
  });
});

describe("revenueRows", () => {
  it("biggest target first, then most expected, with ramp month labels", () => {
    const rows = revenueRows([
      { name: "New", rampMonth: null, role: "rep", target: null, closed: 0, expected: 0, ceiling: 0 },
      { name: "Small", rampMonth: 1, role: "rep", target: 5_000, closed: 0, expected: 100, ceiling: 200 },
      { name: "Big", rampMonth: 4, role: "enterprise", target: 20_000, closed: 1_000, expected: 3_000, ceiling: 9_000 },
      { name: "Small, more expected", rampMonth: 2, role: "rep", target: 5_000, closed: 0, expected: 900, ceiling: 900 },
    ]);
    expect(rows.map((r) => r.name)).toEqual(["Big", "Small, more expected", "Small", "New"]);
    expect(rows[0].ramp).toBe("Month 4, enterprise");
    expect(rows[3].ramp).toBe("Not started");
  });
});

describe("emailRows", () => {
  it("one row per rep and enterprise seller, zeros for anyone with no emails", () => {
    const rows = emailRows(
      [
        { ownerId: 1, name: "Rep One", role: "rep" },
        { ownerId: 9, name: "Big Seller", role: "enterprise" },
      ],
      new Map([[1, { sent: 12, people: 9, replied: 3, accepted: 1 }]]),
    );
    expect(rows).toEqual([
      { ownerId: 1, name: "Rep One", role: "rep", sent: 12, people: 9, replied: 3, accepted: 1 },
      { ownerId: 9, name: "Big Seller", role: "enterprise", sent: 0, people: 0, replied: 0, accepted: 0 },
    ]);
  });
});
