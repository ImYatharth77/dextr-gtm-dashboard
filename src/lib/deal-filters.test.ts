import { describe, expect, it } from "vitest";
import { applyFilters, DEFAULT_FILTERS, dealsCsv, filterCount, matches, nextSort, pickerOptions, readFilters, writeFilters, type DealRow, type Filters } from "./deal-filters";

const deal = (d: Partial<DealRow>): DealRow => ({
  id: 1,
  name: "Harbor Inn",
  company: null,
  stage: "demo_held",
  stageLabel: "Demo Held",
  open: true,
  ownerId: 1,
  owner: "Rep One",
  acv: 3600,
  createdAt: "2026-10-05",
  lastTouchAt: "2026-10-15",
  lastTouchText: null,
  daysSinceTouch: 4,
  touchLevel: 1,
  nextStep: null,
  flags: [],
  timingLabel: null,
  ...d,
});
const f = (patch: Partial<Filters>): Filters => ({ ...DEFAULT_FILTERS, ...patch });

describe("address bar round trip", () => {
  it("defaults write nothing, and anything set comes back the same", () => {
    expect(writeFilters(DEFAULT_FILTERS)).toBe("");
    const set = f({ q: "inn", owners: ["Rep One", "Rep Two"], stages: ["demo_held"], status: "open", touch: "7", amount: "missing", flag: "yes", from: "2026-10-01", to: "2026-10-10", sort: "acv", dir: "desc" });
    expect(readFilters(new URLSearchParams(writeFilters(set)))).toEqual(set);
  });

  it("ignores values it doesn't know rather than failing", () => {
    const r = readFilters(new URLSearchParams("status=maybe&touch=99&sort=evil&dir=sideways&from=10/01/2026&owner=,,"));
    expect(r).toEqual(DEFAULT_FILTERS);
  });

  it("reads an owner link from Home", () => {
    expect(readFilters(new URLSearchParams("owner=Divya%20Arora")).owners).toEqual(["Divya Arora"]);
  });
});

describe("matches", () => {
  it("search covers deal and company names, any case", () => {
    expect(matches(deal({ company: "Lafayette Group" }), f({ q: "LAFAY" }))).toBe(true);
    expect(matches(deal({}), f({ q: "  harbor " }))).toBe(true);
    expect(matches(deal({}), f({ q: "lenox" }))).toBe(false);
  });

  it("status: open, won and lost", () => {
    expect(matches(deal({ open: false, stage: "closed_won" }), f({ status: "open" }))).toBe(false);
    expect(matches(deal({ open: false, stage: "closed_won" }), f({ status: "won" }))).toBe(true);
    expect(matches(deal({ open: false, stage: "closed_lost" }), f({ status: "won" }))).toBe(false);
  });

  it("last touch 'over N days' includes never-touched deals; 'never' is only those", () => {
    expect(matches(deal({ daysSinceTouch: 7 }), f({ touch: "7" }))).toBe(false);
    expect(matches(deal({ daysSinceTouch: 8 }), f({ touch: "7" }))).toBe(true);
    expect(matches(deal({ daysSinceTouch: null }), f({ touch: "7" }))).toBe(true);
    expect(matches(deal({ daysSinceTouch: 30 }), f({ touch: "never" }))).toBe(false);
    expect(matches(deal({ daysSinceTouch: null }), f({ touch: "never" }))).toBe(true);
  });

  it("amount and warnings", () => {
    expect(matches(deal({ acv: null }), f({ amount: "missing" }))).toBe(true);
    expect(matches(deal({ acv: null }), f({ amount: "set" }))).toBe(false);
    expect(matches(deal({ flags: ["Stuck"] }), f({ flag: "no" }))).toBe(false);
    expect(matches(deal({ flags: [] }), f({ flag: "yes" }))).toBe(false);
  });

  it("created dates include both ends, and a deal with no date never matches a range", () => {
    expect(matches(deal({ createdAt: "2026-10-01" }), f({ from: "2026-10-01", to: "2026-10-05" }))).toBe(true);
    expect(matches(deal({ createdAt: "2026-10-05" }), f({ from: "2026-10-01", to: "2026-10-05" }))).toBe(true);
    expect(matches(deal({ createdAt: "2026-10-06" }), f({ to: "2026-10-05" }))).toBe(false);
    expect(matches(deal({ createdAt: null }), f({ from: "2026-10-01" }))).toBe(false);
  });

  it("owner and stage pickers allow several at once", () => {
    expect(matches(deal({ owner: "Rep Two" }), f({ owners: ["Rep One", "Rep Two"] }))).toBe(true);
    expect(matches(deal({ stage: "negotiations" }), f({ stages: ["demo_held"] }))).toBe(false);
  });
});

describe("sorting", () => {
  const deals = [
    deal({ id: 1, name: "B", stage: "negotiations", acv: 100 }),
    deal({ id: 2, name: "A", stage: "qualified_opp", acv: null }),
    deal({ id: 3, name: "C", stage: "closed_won", acv: 900 }),
  ];
  it("stages sort in pipeline order, not alphabetically", () => {
    expect(applyFilters(deals, f({ sort: "stage" })).map((d) => d.name)).toEqual(["A", "B", "C"]);
  });
  it("blank amounts go last both ways", () => {
    expect(applyFilters(deals, f({ sort: "acv", dir: "desc" })).map((d) => d.name)).toEqual(["C", "B", "A"]);
    expect(applyFilters(deals, f({ sort: "acv", dir: "asc" })).map((d) => d.name)).toEqual(["B", "C", "A"]);
  });
  it("a new number column starts biggest first; clicking again flips it", () => {
    expect(nextSort(f({}), "acv")).toEqual({ sort: "acv", dir: "desc" });
    expect(nextSort(f({}), "owner")).toEqual({ sort: "owner", dir: "asc" });
    expect(nextSort(f({ sort: "acv", dir: "desc" }), "acv")).toEqual({ sort: "acv", dir: "asc" });
  });
});

describe("picker counts and the filter badge", () => {
  it("each option counts the deals it would show under the other filters", () => {
    const deals = [deal({ owner: "Rep One", open: true }), deal({ owner: "Rep One", open: false, stage: "closed_won" }), deal({ owner: "Rep Two", open: true })];
    const o = pickerOptions(deals, f({ status: "open", owners: ["Rep Two"] }));
    expect(o.owners).toEqual([
      { value: "Rep One", label: "Rep One", count: 1 },
      { value: "Rep Two", label: "Rep Two", count: 1 },
    ]);
    expect(o.stages.find((s) => s.value === "demo_held")?.count).toBe(1); // Rep Two's only
  });
  it("counts filters set, not search or sort", () => {
    expect(filterCount(f({ q: "x", sort: "acv" }))).toBe(0);
    expect(filterCount(f({ owners: ["a", "b"], from: "2026-10-01", to: "2026-10-02", status: "open" }))).toBe(3);
  });
});

describe("CSV", () => {
  it("quotes commas, quotes and line breaks, and defuses formulas", () => {
    const out = dealsCsv([deal({ name: 'Inn, "The"', lastTouchText: "Line 1\nLine 2", nextStep: "=HYPERLINK(1)" })]).split("\n");
    expect(out[0]).toContain("Deal,Company,Stage");
    expect(dealsCsv([deal({ name: 'Inn, "The"' })])).toContain('"Inn, ""The"""');
    expect(dealsCsv([deal({ nextStep: "=HYPERLINK(1)" })])).toContain("'=HYPERLINK(1)");
  });
});
