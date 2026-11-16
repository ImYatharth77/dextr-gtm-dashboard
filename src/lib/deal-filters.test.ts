import { describe, expect, it } from "vitest";
import type { Fix } from "@/lib/activity/attention";
import type { ActivityDeal } from "@/lib/activity/load";
import type { Reconnect } from "@/lib/activity/reconnect";
import { DEFAULT_RIGOR } from "@/lib/settings";
import {
  applyFilters,
  clearFilters,
  DEFAULT_FILTERS,
  dealsCsv,
  filterCount,
  groupByOwner,
  matches,
  nextSort,
  pickerOptions,
  readFilters,
  switchView,
  toRows,
  writeFilters,
  type DealRow,
  type Filters,
} from "./deal-filters";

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
  source: null,
  createdAt: "2026-10-05",
  lastTouchAt: "2026-10-15",
  lastTouchTime: "2026-10-15T17:00:00Z",
  lastTouchType: "call",
  lastTouchText: null,
  daysSinceTouch: 4,
  touchLevel: 1,
  daysInStage: 3,
  nextStep: null,
  timingLabel: null,
  flags: [],
  fixes: [],
  urgency: 0,
  pushed: false,
  lostReason: null,
  reconnect: null,
  ...d,
});
const fix = (flag: Fix["flag"], level: Fix["level"] = 2): Fix => ({ flag, label: flag, fix: `Fix ${flag}`, level });
const reconnect = (r: Partial<Reconnect>): Reconnect => ({ afterDays: 30, lostOn: "2026-10-01", resurfaceOn: "2026-10-31", dueUntil: "2026-11-06", state: "upcoming", days: 8, reconnected: null, ...r });
// Accounts' old cases run in the All deals view.
const f = (patch: Partial<Filters>): Filters => ({ ...DEFAULT_FILTERS, view: "all", sort: "name", dir: "asc", ...patch });

describe("address bar round trip", () => {
  it("defaults write nothing, and anything set comes back the same", () => {
    expect(writeFilters(DEFAULT_FILTERS)).toBe("");
    const set = f({ q: "inn", owners: ["Rep One", "Rep Two"], stages: ["demo_held"], sources: ["VRMA", "none"], status: "open", touch: "7", last: "email", amount: "missing", warns: ["any", "stuck"], from: "2026-10-01", to: "2026-10-10", rstates: ["due"], sort: "acv", dir: "desc", flat: true });
    expect(readFilters(new URLSearchParams(writeFilters(set)))).toEqual(set);
  });

  it("each view's own starting sort writes nothing", () => {
    expect(writeFilters(f({}))).toBe("?view=all");
    expect(writeFilters(switchView(DEFAULT_FILTERS, "reconnect"))).toBe("?view=reconnect");
  });

  it("ignores values it doesn't know rather than failing", () => {
    const r = readFilters(new URLSearchParams("view=nope&status=maybe&touch=99&last=fax&sort=evil&dir=sideways&from=10/01/2026&owner=,,"));
    expect(r).toEqual(DEFAULT_FILTERS);
  });

  it("reads an owner link from Home", () => {
    expect(readFilters(new URLSearchParams("view=all&owner=Divya%20Arora")).owners).toEqual(["Divya Arora"]);
  });

  it("still reads old Accounts and Activity links", () => {
    expect(readFilters(new URLSearchParams("flag=yes"), "all")).toMatchObject({ view: "all", warns: ["any"], sort: "name" });
    expect(readFilters(new URLSearchParams("flag=no"), "all").warns).toEqual(["none"]);
    expect(readFilters(new URLSearchParams("view=reconnect"))).toMatchObject({ view: "reconnect", sort: "resurface", dir: "asc" });
  });
});

describe("views", () => {
  const needs = deal({ id: 1, fixes: [fix("stuck")], flags: ["stuck"] });
  const fine = deal({ id: 2, name: "Fine Inn" });
  const lost = deal({ id: 3, name: "Lost Inn", open: false, stage: "closed_lost", reconnect: reconnect({}) });
  it("Needs attention is the deals with something to fix, Reconnect the lost deals with a resurface date, All deals everything", () => {
    const ids = (view: Filters["view"]) => applyFilters([needs, fine, lost], switchView(DEFAULT_FILTERS, view)).map((d) => d.id);
    expect(ids("attention")).toEqual([1]);
    expect(ids("reconnect")).toEqual([3]);
    expect(ids("all").sort()).toEqual([1, 2, 3]);
  });

  it("a filter a view doesn't show doesn't apply there", () => {
    expect(matches(needs, { ...DEFAULT_FILTERS, status: "won" })).toBe(true); // no Status in Needs attention
    expect(matches(lost, { ...switchView(DEFAULT_FILTERS, "reconnect"), stages: ["demo_held"] })).toBe(true);
  });

  it("switching view keeps the filters and starts the new view's sort", () => {
    const s = switchView({ ...DEFAULT_FILTERS, owners: ["Rep One"], sort: "acv", dir: "asc" }, "all");
    expect(s).toMatchObject({ view: "all", owners: ["Rep One"], sort: "name", dir: "asc" });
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

  it("deal source: any one chosen, and 'none' for deals with no source", () => {
    expect(matches(deal({ source: "VRMA" }), f({ sources: ["VRMA", "DAI"] }))).toBe(true);
    expect(matches(deal({ source: "Glamping Show" }), f({ sources: ["VRMA"] }))).toBe(false);
    expect(matches(deal({ source: null }), f({ sources: ["none"] }))).toBe(true);
    expect(matches(deal({ source: "DAI" }), f({ sources: ["none"] }))).toBe(false);
    expect(matches(deal({ source: "DAI" }), { ...DEFAULT_FILTERS, view: "reconnect", sources: ["VRMA"] })).toBe(false);
  });

  it("last activity type, or none logged", () => {
    expect(matches(deal({ lastTouchType: "email" }), f({ last: "email" }))).toBe(true);
    expect(matches(deal({ lastTouchType: "call" }), f({ last: "email" }))).toBe(false);
    expect(matches(deal({ lastTouchType: null }), f({ last: "none" }))).toBe(true);
    expect(matches(deal({ lastTouchType: "meeting" }), f({ last: "none" }))).toBe(false);
  });

  it("amount", () => {
    expect(matches(deal({ acv: null }), f({ amount: "missing" }))).toBe(true);
    expect(matches(deal({ acv: null }), f({ amount: "set" }))).toBe(false);
  });

  it("warnings: any, none, or particular ones (a deal matches any chosen)", () => {
    expect(matches(deal({ flags: ["stuck"] }), f({ warns: ["none"] }))).toBe(false);
    expect(matches(deal({ flags: [] }), f({ warns: ["any"] }))).toBe(false);
    expect(matches(deal({ flags: ["stuck"] }), f({ warns: ["no_amount", "stuck"] }))).toBe(true);
    expect(matches(deal({ flags: ["no_amount"] }), f({ warns: ["stuck"] }))).toBe(false);
  });

  it("Needs attention filters on what it asks to fix, so a pushed deal's excused warnings don't count", () => {
    const pushed = deal({ flags: ["stuck", "no_amount"], fixes: [fix("no_amount", 1)], pushed: true });
    expect(matches(pushed, { ...DEFAULT_FILTERS, warns: ["stuck"] })).toBe(false);
    expect(matches(pushed, f({ warns: ["stuck"] }))).toBe(true);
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

  it("reconnect states", () => {
    const r = switchView(DEFAULT_FILTERS, "reconnect");
    expect(matches(deal({ reconnect: reconnect({ state: "due" }) }), { ...r, rstates: ["due"] })).toBe(true);
    expect(matches(deal({ reconnect: reconnect({ state: "expired" }) }), { ...r, rstates: ["due", "upcoming"] })).toBe(false);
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
  it("last touch sorts by the exact time, never-touched last both ways", () => {
    const t = [deal({ name: "Old", lastTouchTime: "2026-10-01T10:00:00Z" }), deal({ name: "Never", lastTouchTime: null, lastTouchAt: null }), deal({ name: "New", lastTouchTime: "2026-10-01T18:00:00Z" })];
    expect(applyFilters(t, f({ sort: "lastTouchAt", dir: "desc" })).map((d) => d.name)).toEqual(["New", "Old", "Never"]);
    expect(applyFilters(t, f({ sort: "lastTouchAt", dir: "asc" })).map((d) => d.name)).toEqual(["Old", "New", "Never"]);
  });
  it("longest untouched counts never-touched deals as the longest", () => {
    const t = [deal({ name: "Week", daysSinceTouch: 7 }), deal({ name: "Never", daysSinceTouch: null }), deal({ name: "Day", daysSinceTouch: 1 })];
    expect(applyFilters(t, f({ sort: "untouched", dir: "desc" })).map((d) => d.name)).toEqual(["Never", "Week", "Day"]);
  });
  it("most urgent first, as Needs attention always ranked: urgency, then ACV, then longest untouched", () => {
    const u = [
      deal({ name: "Low", urgency: 10, fixes: [fix("stuck")] }),
      deal({ name: "High small", urgency: 40, acv: 100, fixes: [fix("no_follow_up_after_demo", 3)] }),
      deal({ name: "High big", urgency: 40, acv: 900, fixes: [fix("no_follow_up_after_demo", 3)] }),
    ];
    expect(applyFilters(u, DEFAULT_FILTERS).map((d) => d.name)).toEqual(["High big", "High small", "Low"]);
  });
  it("reconnect: due soonest, then coming up, then reconnected and dropped off, latest first", () => {
    const r = [
      deal({ name: "Expired", reconnect: reconnect({ state: "expired", resurfaceOn: "2026-09-01" }) }),
      deal({ name: "Upcoming", reconnect: reconnect({ state: "upcoming", days: 4 }) }),
      deal({ name: "Due later", reconnect: reconnect({ state: "due", days: 5 }) }),
      deal({ name: "Due now", reconnect: reconnect({ state: "due", days: 1 }) }),
      deal({ name: "Done", reconnect: reconnect({ state: "reconnected", resurfaceOn: "2026-10-10" }) }),
    ];
    expect(applyFilters(r, switchView(DEFAULT_FILTERS, "reconnect")).map((d) => d.name)).toEqual(["Due now", "Due later", "Upcoming", "Done", "Expired"]);
  });
  it("a new number column starts biggest first; clicking again flips it", () => {
    expect(nextSort(f({}), "acv")).toEqual({ sort: "acv", dir: "desc" });
    expect(nextSort(f({}), "owner")).toEqual({ sort: "owner", dir: "asc" });
    expect(nextSort(f({ sort: "acv", dir: "desc" }), "acv")).toEqual({ sort: "acv", dir: "asc" });
  });
});

describe("groups by owner", () => {
  it("the owner with the most to do first, then A to Z; deals keep their order", () => {
    const rows = [deal({ id: 1, owner: "Bea" }), deal({ id: 2, owner: "Al" }), deal({ id: 3, owner: "Bea" }), deal({ id: 4, owner: "Cy" })];
    expect(groupByOwner(rows).map((g) => [g.owner, g.deals.map((d) => d.id)])).toEqual([
      ["Bea", [1, 3]],
      ["Al", [2]],
      ["Cy", [4]],
    ]);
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
  it("lists each deal source here, A to Z, then 'No source'", () => {
    const deals = [deal({ source: "VRMA" }), deal({ source: "Glamping Show" }), deal({ source: "VRMA", owner: "Rep Two" }), deal({ source: null })];
    expect(pickerOptions(deals, f({ owners: ["Rep One"] })).sources).toEqual([
      { value: "Glamping Show", label: "Glamping Show", count: 1 },
      { value: "VRMA", label: "VRMA", count: 1 },
      { value: "none", label: "No source", count: 1 },
    ]);
  });
  it("Needs attention offers no 'No warnings'; the other views do", () => {
    const deals = [deal({ fixes: [fix("stuck")], flags: ["stuck"] })];
    expect(pickerOptions(deals, DEFAULT_FILTERS).warns.map((w) => w.value)).toEqual(["any", "stuck"]);
    expect(pickerOptions(deals, f({})).warns.map((w) => w.value)).toEqual(["any", "stuck", "none"]);
  });
  it("counts this view's filters set, not search or sort", () => {
    expect(filterCount(f({ q: "x", sort: "acv" }))).toBe(0);
    expect(filterCount(f({ owners: ["a", "b"], from: "2026-10-01", to: "2026-10-02", status: "open" }))).toBe(3);
    expect(filterCount({ ...DEFAULT_FILTERS, status: "open" })).toBe(0); // not shown in Needs attention
  });
  it("clearing keeps the sort and the other views' filters", () => {
    const c = clearFilters({ ...DEFAULT_FILTERS, q: "inn", owners: ["a"], status: "won", sort: "acv", dir: "asc" });
    expect(c).toMatchObject({ q: "", owners: [], status: "won", sort: "acv" });
  });
});

describe("rows from the activity data", () => {
  it("adds the company, Pacific dates and what Needs attention asks for", () => {
    const a = {
      id: 7,
      name: "Harbor Inn",
      stage: "demo_held",
      stageLabel: "Demo Held",
      open: true,
      ownerId: 1,
      owner: "Rep One",
      acv: null,
      createdAt: "2026-10-02T05:00:00Z",
      timing: null,
      timingLabel: null,
      pushed: null,
      lastTouch: { at: "2026-10-16T02:00:00Z", type: "email", title: "Pricing", direction: null, status: null, durationMs: null, disposition: null, ownerName: "Divya" },
      daysSinceTouch: 4,
      touchLevel: 1,
      daysInStage: 2,
      nextStepLabel: null,
      flags: ["no_amount"],
      touches30d: 1,
      lostReason: null,
      reconnect: null,
    } as ActivityDeal;
    const [r] = toRows([a], new Map([[7, "Harbor Group"]]), DEFAULT_RIGOR);
    expect(r).toMatchObject({ company: "Harbor Group", createdAt: "2026-10-01", lastTouchAt: "2026-10-15", lastTouchType: "email", lastTouchText: "Email: Pricing, Divya", pushed: false });
    expect(r.fixes.map((x) => x.flag)).toEqual(["no_amount"]);
    expect(r.urgency).toBeGreaterThan(0);
  });
});

describe("CSV", () => {
  it("quotes commas, quotes and line breaks, and defuses formulas", () => {
    const out = dealsCsv([deal({ name: 'Inn, "The"', lastTouchText: "Line 1\nLine 2", nextStep: "=HYPERLINK(1)" })]).split("\n");
    expect(out[0]).toContain("Deal,Company,Stage,Owner,Deal source,ACV");
    expect(dealsCsv([deal({ source: "Glamping Show" })]).split("\n")[1]).toContain(",Rep One,Glamping Show,3600,");
    expect(dealsCsv([deal({ name: 'Inn, "The"' })])).toContain('"Inn, ""The"""');
    expect(dealsCsv([deal({ nextStep: "=HYPERLINK(1)" })])).toContain("'=HYPERLINK(1)");
  });
  it("names warnings and includes what to do", () => {
    const csv = dealsCsv([deal({ flags: ["stuck"], fixes: [fix("stuck")] })]);
    expect(csv).toContain("Stuck");
    expect(csv).toContain("Fix stuck");
  });
});
