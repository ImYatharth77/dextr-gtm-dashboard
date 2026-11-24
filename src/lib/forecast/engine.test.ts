import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/gtm-status-oct-2026.json";
import {
  DEFAULT_FORECAST_SETTINGS,
  TIMING_LABELS,
  daysBetween,
  forecastDeal,
  forecastMonth,
  lastDayOfMonth,
  rampMonth,
  type ForecastDeal,
  type Member,
  type StageKey,
} from "./engine";
import { EMPTY_PLAN, type PlanLine, type SalesPlan } from "@/lib/targets/plan";

// The answer key is the GTM Status sheet (docs/Dextr GTM Status.xlsx), as of
// Oct 14, 2026. The sheet counts a deal with no Amount as $0, so these checks
// run with missingAmountMonthly = 0 to reproduce it exactly. The dashboard's
// own rule ($300) is checked separately below.
const SHEET = { ...DEFAULT_FORECAST_SETTINGS, missingAmountMonthly: 0 };
const CTX = { asOf: fixture.asOf, month: fixture.month };

const STAGE_BY_LABEL: Record<string, StageKey> = {
  "Qualified Opp": "qualified_opp",
  "Demo Scheduled": "demo_scheduled",
  "Demo Held": "demo_held",
  Negotiations: "negotiations",
  "Contract Sent": "contract_sent",
  "Closed Won": "closed_won",
  "Closed Lost": "closed_lost",
};

// Owner names in the sheet, with made-up IDs for the test.
const MEMBERS: (Member & { sheetName: string })[] = [
  { ownerId: 1, name: "Alex Ramirez", sheetName: "Alex Ramirez", role: "rep", rampStartMonth: "2026-09-01" },
  { ownerId: 2, name: "Raghu Ramdas", sheetName: "Raghu Ramdas", role: "rep", rampStartMonth: "2026-09-01" },
  { ownerId: 3, name: "Divya Arora", sheetName: "Divya Arora", role: "rep", rampStartMonth: "2026-10-01" },
  { ownerId: 4, name: "Mubarak Khan", sheetName: "Mubarak", role: "rep", rampStartMonth: "2026-10-01" },
  { ownerId: 5, name: "Alex Woolsey", sheetName: "Alex Woolsey", role: "enterprise", rampStartMonth: "2026-10-01" },
  { ownerId: 6, name: "Angel Kelchev", sheetName: "Angel Kelchev", role: "leadership", rampStartMonth: null },
  { ownerId: 7, name: "Sajid Shariff", sheetName: "Sajid Shariff", role: "leadership", rampStartMonth: null },
];
const ownerIdOf = (sheetName: string) => MEMBERS.find((m) => m.sheetName === sheetName)!.ownerId;

// The sheet's October targets, as plan lines (the sheet's names map to the IDs above).
const line = (name: string, ownerIds: number[], target: number): PlanLine => ({ key: name.toLowerCase(), name, segment: null, ownerIds, startDate: null, avgArr: null, demoToClose: null, months: { [fixture.month]: target } });
const PLAN: SalesPlan = {
  ...EMPTY_PLAN,
  lines: [
    line("Alex Ramirez", [1], 40_000),
    line("Raghu Ramdas", [2], 40_000),
    line("Divya Arora", [3], 36_000),
    line("Mubarak", [4], 36_000),
    line("Alex Woolsey", [5], 180_000),
    line("Angel / Sajid", [6, 7], 0),
    line("Offshore AE 3", [], 25_000),
  ],
};

const deals: (ForecastDeal & { sheet: (typeof fixture.deals)[number]["sheet"] })[] = fixture.deals.map((d, i) => ({
  id: i + 1,
  name: d.name,
  ownerId: ownerIdOf(d.owner),
  stage: STAGE_BY_LABEL[d.stage],
  amountMonthly: d.fee ?? null,
  enteredStageOn: d.entered,
  closedOn: d.closed,
  pushed: d.override === "Pushed / inactive",
  sheet: d.sheet,
}));

const money = (n: number) => Math.round(n * 100) / 100;

// The sheet with the Oct 16 change: Expected and Ceiling count only deals from
// Demo Scheduled onwards. A Qualified Opp adds nothing; a Demo Scheduled deal
// that isn't pushed adds its full ACV to Ceiling (the sheet left it at $0).
type Sheet = (typeof deals)[number]["sheet"];
function withNewRule(d: (typeof deals)[number]): Sheet {
  if (d.stage === "qualified_opp") return { ...d.sheet, probability: 0, expected: 0, ceiling: 0 };
  if (d.stage === "demo_scheduled" && !d.pushed) return { ...d.sheet, ceiling: (d.amountMonthly ?? 0) * 12 };
  return d.sheet;
}
/** What the rule changes for a group of deals, to add to the sheet's totals. */
function ruleDelta(group: (typeof deals)[number][]) {
  return group.reduce(
    (t, d) => ({ expected: t.expected + withNewRule(d).expected - d.sheet.expected, ceiling: t.ceiling + withNewRule(d).ceiling - d.sheet.ceiling }),
    { expected: 0, ceiling: 0 },
  );
}

describe("every deal matches the GTM Status sheet", () => {
  it("has the 99 deals from the sheet", () => {
    expect(deals).toHaveLength(99);
  });

  it.each(deals.map((d) => [d.name, d] as const))("%s", (_name, deal) => {
    const got = forecastDeal(deal, CTX, SHEET);
    const want = withNewRule(deal);
    expect(TIMING_LABELS[got.timing]).toBe(want.timing);
    expect(got.chance).toBe(want.chance);
    expect(got.probability).toBe(want.probability);
    expect(money(got.expected)).toBe(money(want.expected));
    expect(money(got.ceiling)).toBe(money(want.ceiling));
    if (want.daysInStage !== null) expect(got.daysInStage).toBe(want.daysInStage);
    else expect(got.daysInStage).toBeNull();
  });
});

describe("rep and company totals match the sheet", () => {
  const summary = forecastMonth(deals, MEMBERS, CTX, SHEET, PLAN);
  const sheet = fixture.summary as Record<string, { rampMonth: number | null; target: number | null; closed: number; expected: number; ceiling: number }>;

  it.each(["Raghu Ramdas", "Alex Ramirez", "Divya Arora", "Mubarak"])("%s", (sheetName) => {
    const row = summary.members.find((m) => m.ownerId === ownerIdOf(sheetName))!;
    const want = sheet[sheetName];
    const delta = ruleDelta(deals.filter((d) => d.ownerId === ownerIdOf(sheetName) && d.stage !== "closed_lost"));
    expect(row.rampMonth).toBe(want.rampMonth);
    expect(row.target).toBe(want.target);
    expect(money(row.closed)).toBe(money(want.closed));
    expect(money(row.expected)).toBe(money(want.expected + delta.expected));
    expect(money(row.ceiling)).toBe(money(want.ceiling + delta.ceiling));
  });

  it("Leadership (Angel, Sajid)", () => {
    const want = sheet["Leadership (Angel, Sajid)"];
    const delta = ruleDelta(deals.filter((d) => (d.ownerId === 6 || d.ownerId === 7) && d.stage !== "closed_lost"));
    expect(money(summary.leadership.closed)).toBe(money(want.closed));
    expect(money(summary.leadership.expected)).toBe(money(want.expected + delta.expected));
    expect(money(summary.leadership.ceiling)).toBe(money(want.ceiling + delta.ceiling));
  });

  it("Company, which in the sheet is reps plus leadership (enterprise kept separate)", () => {
    const want = sheet.Company;
    const repsAndLeadership = summary.members
      .filter((m) => m.role === "rep")
      .reduce((t, m) => ({ closed: t.closed + m.closed, expected: t.expected + m.expected, ceiling: t.ceiling + m.ceiling }), {
        closed: summary.leadership.closed,
        expected: summary.leadership.expected,
        ceiling: summary.leadership.ceiling,
      });
    const delta = ruleDelta(deals.filter((d) => d.ownerId !== 5 && d.stage !== "closed_lost"));
    expect(money(repsAndLeadership.closed)).toBe(money(want.closed));
    expect(money(repsAndLeadership.expected)).toBe(money(want.expected + delta.expected));
    expect(money(repsAndLeadership.ceiling)).toBe(money(want.ceiling + delta.ceiling));
    expect(summary.members.filter((m) => m.role === "rep").reduce((s, m) => s + m.target!, 0)).toBe(want.target);
  });

  it("the company target is every plan line: Alex Woolsey and an unhired seat too ($152,000 + $180,000 + $25,000)", () => {
    expect(summary.company.target).toBe(357_000);
  });

  it("a shared line counts for the line, not for either seller, and an unhired seat has no deals", () => {
    const shared = summary.lines.find((l) => l.key === "angel / sajid")!;
    expect(shared.target).toBe(0); // the model's "-": in the plan, nothing due
    expect(shared.closed).toBe(summary.leadership.closed);
    const seat = summary.lines.find((l) => l.key === "offshore ae 3")!;
    expect(seat).toMatchObject({ target: 25_000, closed: 0, expected: 0, ownerIds: [] });
    const raghu = summary.lines.find((l) => l.key === "raghu ramdas")!;
    expect(raghu.closed).toBe(summary.members.find((m) => m.ownerId === 2)!.closed);
  });

  it("no plan, no targets", () => {
    const none = forecastMonth(deals, MEMBERS, CTX, SHEET);
    expect(none.company.target).toBe(0);
    expect(none.members.every((m) => m.target === null)).toBe(true);
    expect(none.lines).toEqual([]);
  });
});

describe("the dashboard's $300 rule for deals with no Amount", () => {
  const summary = forecastMonth(deals, MEMBERS, CTX, DEFAULT_FORECAST_SETTINGS);

  it("counts a blank-Amount deal at $3,600 ACV and flags it", () => {
    const d = summary.deals.find((x) => x.name === "1895 Washington Hotel & Spa - Mark & Valerie")!;
    expect(d.noAmount).toBe(true);
    expect(d.acv).toBe(3600);
    expect(d.expected).toBeCloseTo(3600 * 0.25 * 0.2);
  });

  // With Qualified Opps no longer counted, only a Demo Scheduled deal with no
  // Amount adds anything: $3,600 x 20% x 25% = $180 to Expected, $3,600 to Ceiling.
  const sheetRule = forecastMonth(deals, MEMBERS, CTX, SHEET);
  it("raises Alex Ramirez's Expected by $900 (5 Demo Scheduled with no Amount; his 20 Qualified Opps add nothing)", () => {
    const id = ownerIdOf("Alex Ramirez");
    const now = summary.members.find((m) => m.ownerId === id)!;
    const before = sheetRule.members.find((m) => m.ownerId === id)!;
    expect(money(now.expected - before.expected)).toBe(900);
    expect(money(now.ceiling - before.ceiling)).toBe(18_000);
  });

  it("raises leadership's Expected by $360 (two Demo Scheduled with no Amount; the two pushed ones stay at $0)", () => {
    expect(money(summary.leadership.expected - sheetRule.leadership.expected)).toBe(360);
  });

  it("Ceiling is never below Expected, for any rep or deal", () => {
    for (const m of summary.members) expect(m.ceiling).toBeGreaterThanOrEqual(m.expected);
    for (const d of summary.deals) expect(d.ceiling).toBeGreaterThanOrEqual(d.expected);
  });

  it("doesn't change deals that have an Amount", () => {
    const withAmount = summary.deals.filter((d) => !d.noAmount);
    const sheetVersion = forecastMonth(deals, MEMBERS, CTX, SHEET).deals.filter((d) => !d.noAmount);
    expect(withAmount.map((d) => d.expected)).toEqual(sheetVersion.map((d) => d.expected));
  });
});

describe("timing rules, edge by edge", () => {
  const base: ForecastDeal = { id: 1, name: "x", ownerId: 1, stage: "demo_held", amountMonthly: 300, enteredStageOn: null, closedOn: null, pushed: false };
  const timingOf = (d: Partial<ForecastDeal>, asOf = "2026-10-14") => forecastDeal({ ...base, ...d }, { asOf, month: "2026-10" }).timing;

  it("Demo Held entered Oct 1 + 30 days = Oct 31: on pace (on or before month end)", () => {
    expect(timingOf({ enteredStageOn: "2026-10-01" })).toBe("on_pace");
  });
  it("entered Oct 2 + 30 = Nov 1: first week next month", () => {
    expect(timingOf({ enteredStageOn: "2026-10-02" })).toBe("first_week_next_month");
  });
  it("entered Oct 8 + 30 = Nov 7: still first week next month", () => {
    expect(timingOf({ enteredStageOn: "2026-10-08" })).toBe("first_week_next_month");
  });
  it("entered Oct 9 + 30 = Nov 8: later next month", () => {
    expect(timingOf({ enteredStageOn: "2026-10-09" })).toBe("later_next_month");
  });
  it("exactly 30 days in Demo Held is not past pace; 31 is", () => {
    expect(timingOf({ enteredStageOn: "2026-09-14" })).toBe("on_pace");
    expect(timingOf({ enteredStageOn: "2026-09-13" })).toBe("past_pace");
  });
  it("exactly 60 days is past pace; 61 is stalled", () => {
    expect(timingOf({ enteredStageOn: "2026-08-15" })).toBe("past_pace");
    expect(timingOf({ enteredStageOn: "2026-08-14" })).toBe("stalled");
  });
  it("no stage date: past pace", () => {
    expect(timingOf({ enteredStageOn: null })).toBe("past_pace");
  });
  it("pushed beats everything except Closed Won", () => {
    expect(timingOf({ stage: "qualified_opp", pushed: true })).toBe("pushed_inactive");
    expect(timingOf({ stage: "closed_won", pushed: true, closedOn: "2026-10-02" })).toBe("closed");
  });
  it("a pushed late-stage deal has no ceiling", () => {
    const d = forecastDeal({ ...base, enteredStageOn: "2026-10-01", pushed: true }, { asOf: "2026-10-14", month: "2026-10" });
    expect(d.ceiling).toBe(0);
    expect(d.expected).toBe(0);
  });
  it("Closed Won counts only if it closed this month", () => {
    const ctx = { asOf: "2026-10-14", month: "2026-10" };
    expect(forecastDeal({ ...base, stage: "closed_won", closedOn: "2026-10-12" }, ctx).expected).toBe(3600);
    expect(forecastDeal({ ...base, stage: "closed_won", closedOn: "2026-09-30" }, ctx).expected).toBe(0);
  });
  it("Closed Lost deals are left out of the month", () => {
    const s = forecastMonth([{ ...base, stage: "closed_lost" }], [], { asOf: "2026-10-14", month: "2026-10" });
    expect(s.deals).toHaveLength(0);
  });
});

describe("ramp months", () => {
  it("counts ramp months from the ramp start month", () => {
    expect(rampMonth("2026-09-01", "2026-10")).toBe(2);
    expect(rampMonth("2026-10-01", "2026-10")).toBe(1);
    expect(rampMonth("2026-10-01", "2026-09")).toBeNull();
    expect(rampMonth(null, "2026-10")).toBeNull();
    expect(rampMonth("2026-09-01", "2027-03")).toBe(7);
  });
});

describe("calendar helpers", () => {
  it("handles month ends, including February", () => {
    expect(lastDayOfMonth("2026-10")).toBe("2026-10-31");
    expect(lastDayOfMonth("2027-02")).toBe("2027-02-28");
    expect(lastDayOfMonth("2028-02")).toBe("2028-02-29");
  });
  it("counts calendar days, unaffected by daylight saving", () => {
    expect(daysBetween("2026-10-31", "2026-11-02")).toBe(2);
    expect(daysBetween("2026-09-14", "2026-10-14")).toBe(30);
  });
});
