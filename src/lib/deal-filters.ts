// The Deals screen's three views (Needs attention, All deals, Reconnect),
// their filters, sort and CSV, as plain functions so the rules are
// unit-tested (deal-filters.test.ts). Filters live in the address bar, so a
// filtered view can be bookmarked or shared.

import { fixesFor, urgency, type Fix } from "@/lib/activity/attention";
import type { ActivityDeal } from "@/lib/activity/load";
import type { Reconnect } from "@/lib/activity/reconnect";
import { FLAG_LABELS, type Flag } from "@/lib/activity/rigor";
import { activityLine } from "@/lib/activity/text";
import { ALL_STAGES } from "@/lib/forecast/engine";
import type { RigorSettings } from "@/lib/settings";
import { pacificDateKey } from "@/lib/time/pacific";

export type DealRow = {
  id: number;
  name: string;
  company: string | null;
  stage: string; // stage key, e.g. "demo_held"
  stageLabel: string;
  open: boolean;
  ownerId: number | null;
  owner: string;
  acv: number | null;
  /** HubSpot's Deal Source (Glamping Show, VRMA, DAI), or null. */
  source: string | null;
  createdAt: string | null; // YYYY-MM-DD, Pacific
  lastTouchAt: string | null; // YYYY-MM-DD, Pacific
  /** The last touch's exact time, for "Oct 21, 3:05 PM". */
  lastTouchTime: string | null;
  /** call, email, meeting… or null when nothing is logged. */
  lastTouchType: string | null;
  /** "Email: Pricing follow-up, Divya", tidied to one line. */
  lastTouchText: string | null;
  daysSinceTouch: number | null;
  touchLevel: 0 | 1 | 2 | 3;
  daysInStage: number | null;
  nextStep: string | null;
  timingLabel: string | null;
  /** Every warning on the deal. */
  flags: Flag[];
  /** What Needs attention asks for: open deals only, timing warnings excused when pushed. Worst first. */
  fixes: Fix[];
  urgency: number;
  pushed: boolean;
  lostReason: string | null;
  reconnect: Reconnect | null;
};

/** The deal list's rows, from the activity data and each deal's company. */
export function toRows(deals: ActivityDeal[], companyOf: Map<number, string>, rigor: RigorSettings): DealRow[] {
  return deals.map((d) => {
    const fixes = d.open ? fixesFor({ ...d, pushed: d.pushed !== null }, rigor) : [];
    return {
      id: d.id,
      name: d.name,
      company: companyOf.get(d.id) ?? null,
      stage: d.stage,
      stageLabel: d.stageLabel,
      open: d.open,
      ownerId: d.ownerId,
      owner: d.owner,
      acv: d.acv,
      source: d.source,
      createdAt: d.createdAt ? pacificDateKey(d.createdAt) : null,
      lastTouchAt: d.lastTouch ? pacificDateKey(d.lastTouch.at) : null,
      lastTouchTime: d.lastTouch?.at ?? null,
      lastTouchType: d.lastTouch?.type ?? null,
      lastTouchText: d.lastTouch ? `${activityLine(d.lastTouch)}${d.lastTouch.ownerName ? `, ${d.lastTouch.ownerName}` : ""}` : null,
      daysSinceTouch: d.daysSinceTouch,
      touchLevel: d.touchLevel,
      daysInStage: d.daysInStage,
      nextStep: d.nextStepLabel,
      timingLabel: d.timingLabel,
      flags: d.flags,
      fixes,
      urgency: urgency(fixes),
      pushed: d.pushed !== null,
      lostReason: d.lostReason,
      reconnect: d.reconnect,
    };
  });
}

export type View = "attention" | "all" | "reconnect";
export const VIEWS: View[] = ["attention", "all", "reconnect"];

export type SortKey = "urgency" | "untouched" | "name" | "stage" | "owner" | "acv" | "createdAt" | "lastTouchAt" | "daysInStage" | "nextStep" | "lostOn" | "resurface";
const SORT_KEYS = ["urgency", "untouched", "name", "stage", "owner", "acv", "createdAt", "lastTouchAt", "daysInStage", "nextStep", "lostOn", "resurface"] as const;

export type Filters = {
  view: View;
  q: string;
  owners: string[];
  stages: string[];
  /** Deal Sources, plus "none" (no source set). A deal matches any one chosen. */
  sources: string[];
  status: "all" | "open" | "won" | "lost";
  /** "Over N days ago" (counting never-touched deals), or never touched. */
  touch: "any" | "3" | "7" | "10" | "never";
  /** What the last touch was. */
  last: "any" | "call" | "email" | "meeting" | "none";
  amount: "any" | "set" | "missing";
  /** Warning types, plus "any" (has a warning) and "none" (has none). A deal matches any one chosen. */
  warns: string[];
  from: string;
  to: string;
  /** Reconnect states: due, upcoming, reconnected, expired. */
  rstates: string[];
  sort: SortKey;
  dir: "asc" | "desc";
  /** Needs attention: one list instead of a group per owner. */
  flat: boolean;
};

/** Each view's starting sort: the most urgent first, A to Z, or due soonest first. */
export const VIEW_SORT: Record<View, Pick<Filters, "sort" | "dir">> = {
  attention: { sort: "urgency", dir: "desc" },
  all: { sort: "name", dir: "asc" },
  reconnect: { sort: "resurface", dir: "asc" },
};

/** The filters each view shows; the others are kept but don't apply there. */
export const VIEW_FILTERS: Record<View, (keyof Filters)[]> = {
  attention: ["owners", "stages", "sources", "warns", "touch", "last", "amount", "from"],
  all: ["owners", "stages", "sources", "status", "warns", "touch", "last", "amount", "from"],
  reconnect: ["owners", "sources", "rstates", "touch", "last", "amount", "from"],
};

export const DEFAULT_FILTERS: Filters = {
  view: "attention",
  q: "",
  owners: [],
  stages: [],
  sources: [],
  status: "all",
  touch: "any",
  last: "any",
  amount: "any",
  warns: [],
  from: "",
  to: "",
  rstates: [],
  ...VIEW_SORT.attention,
  flat: false,
};

const shows = (f: Filters, key: keyof Filters) => VIEW_FILTERS[f.view].includes(key);

/**
 * Filters from the address bar. Anything unknown or malformed falls back to
 * the default. Old Accounts and Activity links still read: flag=yes|no,
 * view=reconnect, and a link with no view from Accounts (pass "all").
 */
export function readFilters(p: URLSearchParams, fallbackView: View = "attention"): Filters {
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T) => (allowed.includes(p.get(key) as T) ? (p.get(key) as T) : fallback);
  const list = (key: string) => (p.get(key) ? p.get(key)!.split(",").filter(Boolean) : []);
  const date = (key: string) => (/^\d{4}-\d{2}-\d{2}$/.test(p.get(key) ?? "") ? p.get(key)! : "");
  const view = pick("view", VIEWS, fallbackView);
  const legacyFlag = p.get("flag");
  const sort = pick("sort", SORT_KEYS, VIEW_SORT[view].sort);
  return {
    view,
    q: p.get("q") ?? "",
    owners: list("owner"),
    stages: list("stage"),
    sources: list("source"),
    status: pick("status", ["all", "open", "won", "lost"] as const, "all"),
    touch: pick("touch", ["any", "3", "7", "10", "never"] as const, "any"),
    last: pick("last", ["any", "call", "email", "meeting", "none"] as const, "any"),
    amount: pick("amount", ["any", "set", "missing"] as const, "any"),
    warns: p.has("warn") ? list("warn") : legacyFlag === "yes" ? ["any"] : legacyFlag === "no" ? ["none"] : [],
    from: date("from"),
    to: date("to"),
    rstates: list("rstate"),
    sort,
    dir: pick("dir", ["asc", "desc"] as const, sort === VIEW_SORT[view].sort ? VIEW_SORT[view].dir : "asc"),
    flat: p.get("flat") === "1",
  };
}

/** The address-bar query for these filters ("" when everything is default). */
export function writeFilters(f: Filters): string {
  const p = new URLSearchParams();
  if (f.view !== DEFAULT_FILTERS.view) p.set("view", f.view);
  if (f.q) p.set("q", f.q);
  if (f.owners.length) p.set("owner", f.owners.join(","));
  if (f.stages.length) p.set("stage", f.stages.join(","));
  if (f.sources.length) p.set("source", f.sources.join(","));
  for (const k of ["status", "touch", "last", "amount"] as const) if (f[k] !== DEFAULT_FILTERS[k]) p.set(k, f[k]);
  if (f.warns.length) p.set("warn", f.warns.join(","));
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (f.rstates.length) p.set("rstate", f.rstates.join(","));
  const start = VIEW_SORT[f.view];
  if (f.sort !== start.sort || f.dir !== start.dir) {
    p.set("sort", f.sort);
    p.set("dir", f.dir);
  }
  if (f.flat) p.set("flat", "1");
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Moving to another view keeps the filters and starts that view's own sort. */
export function switchView(f: Filters, view: View): Filters {
  return { ...f, view, ...VIEW_SORT[view] };
}

/** How many of this view's filters are set (search and sort don't count). */
export function filterCount(f: Filters): number {
  return VIEW_FILTERS[f.view].filter((k) => {
    if (k === "from") return !!(f.from || f.to);
    const v = f[k];
    return Array.isArray(v) ? v.length > 0 : v !== DEFAULT_FILTERS[k];
  }).length;
}

/** The view's filters cleared; search, sort and the other views' filters stay. */
export function clearFilters(f: Filters): Filters {
  const out = { ...f, q: "" };
  for (const k of VIEW_FILTERS[f.view]) {
    if (k === "from") {
      out.from = "";
      out.to = "";
    } else Object.assign(out, { [k]: DEFAULT_FILTERS[k] });
  }
  return out;
}

/** The deals a view starts from, before any filter. */
export function inView(d: DealRow, view: View): boolean {
  if (view === "attention") return d.fixes.length > 0;
  if (view === "reconnect") return d.reconnect !== null;
  return true;
}

/** The warnings a view shows for a deal: Needs attention excuses pushed deals from timing warnings. */
export function warningsIn(d: DealRow, view: View): Flag[] {
  return view === "attention" ? d.fixes.map((x) => x.flag) : d.flags;
}

export function matches(d: DealRow, f: Filters, skip?: keyof Filters): boolean {
  if (!inView(d, f.view)) return false;
  const on = (k: keyof Filters) => k !== skip && shows(f, k);
  const q = f.q.trim().toLowerCase();
  if (q && !d.name.toLowerCase().includes(q) && !(d.company ?? "").toLowerCase().includes(q)) return false;
  if (on("owners") && f.owners.length && !f.owners.includes(d.owner)) return false;
  if (on("stages") && f.stages.length && !f.stages.includes(d.stage)) return false;
  if (on("sources") && f.sources.length && !f.sources.includes(d.source ?? "none")) return false;
  if (on("status")) {
    if (f.status === "open" && !d.open) return false;
    if (f.status === "won" && d.stage !== "closed_won") return false;
    if (f.status === "lost" && d.stage !== "closed_lost") return false;
  }
  if (on("touch")) {
    if (f.touch === "never" && d.daysSinceTouch !== null) return false;
    // "Over N days ago" includes deals never touched.
    if (f.touch !== "any" && f.touch !== "never" && d.daysSinceTouch !== null && d.daysSinceTouch <= Number(f.touch)) return false;
  }
  if (on("last") && f.last !== "any") {
    if (f.last === "none" ? d.lastTouchType !== null : d.lastTouchType !== f.last) return false;
  }
  if (on("amount")) {
    if (f.amount === "set" && d.acv === null) return false;
    if (f.amount === "missing" && d.acv !== null) return false;
  }
  if (on("warns") && f.warns.length) {
    const w = warningsIn(d, f.view);
    const hit = f.warns.some((x) => (x === "any" ? w.length > 0 : x === "none" ? w.length === 0 : w.includes(x as Flag)));
    if (!hit) return false;
  }
  if (on("from")) {
    if (f.from && (!d.createdAt || d.createdAt < f.from)) return false;
    if (f.to && (!d.createdAt || d.createdAt > f.to)) return false;
  }
  if (on("rstates") && f.rstates.length && (!d.reconnect || !f.rstates.includes(d.reconnect.state))) return false;
  return true;
}

const RECONNECT_ORDER: Record<Reconnect["state"], number> = { due: 0, upcoming: 1, reconnected: 2, expired: 3 };
const NEVER = Number.MAX_SAFE_INTEGER;

/** Blank values (no amount, never touched) go last whichever way the column is sorted. */
function blank(d: DealRow, key: SortKey): number {
  const v = key === "lostOn" || key === "resurface" ? d.reconnect : key === "urgency" || key === "untouched" || key === "name" || key === "stage" || key === "owner" ? 1 : d[key];
  return v === null || v === "" ? 1 : 0;
}

function compare(a: DealRow, b: DealRow, key: SortKey): number {
  switch (key) {
    case "urgency": {
      // As Needs attention has always ranked them: most urgent, then biggest, then longest untouched.
      const untouched = (d: DealRow) => d.daysSinceTouch ?? NEVER;
      return a.urgency - b.urgency || (a.acv ?? 0) - (b.acv ?? 0) || untouched(a) - untouched(b);
    }
    case "untouched":
      // Days without a touch, never-touched deals counting as the longest.
      return (a.daysSinceTouch ?? NEVER) - (b.daysSinceTouch ?? NEVER);
    case "stage":
      return ALL_STAGES.indexOf(a.stage as never) - ALL_STAGES.indexOf(b.stage as never);
    case "acv":
      return (a.acv ?? 0) - (b.acv ?? 0);
    case "daysInStage":
      return (a.daysInStage ?? 0) - (b.daysInStage ?? 0);
    case "createdAt":
    case "nextStep":
      return (a[key] ?? "").localeCompare(b[key] ?? "");
    case "lastTouchAt":
      return (a.lastTouchTime ?? "").localeCompare(b.lastTouchTime ?? "");
    case "lostOn":
      return (a.reconnect?.lostOn ?? "").localeCompare(b.reconnect?.lostOn ?? "");
    case "resurface": {
      // Due first (least time left), then coming up (soonest), then reconnected and dropped off (latest first).
      const ra = a.reconnect!;
      const rb = b.reconnect!;
      const s = RECONNECT_ORDER[ra.state] - RECONNECT_ORDER[rb.state];
      if (s) return s;
      return ra.state === "due" || ra.state === "upcoming" ? ra.days - rb.days : rb.resurfaceOn.localeCompare(ra.resurfaceOn);
    }
    default:
      return a[key].localeCompare(b[key], "en", { sensitivity: "base" });
  }
}

/** The deals these filters show, sorted, ties broken by name. */
export function applyFilters(deals: DealRow[], f: Filters): DealRow[] {
  return deals
    .filter((d) => matches(d, f))
    .sort((a, b) => blank(a, f.sort) - blank(b, f.sort) || compare(a, b, f.sort) * (f.dir === "asc" ? 1 : -1) || a.name.localeCompare(b.name));
}

/**
 * Needs attention's groups: one per owner, the owner with the most to do
 * first, deals in the order already sorted.
 */
export function groupByOwner(rows: DealRow[]): { owner: string; deals: DealRow[] }[] {
  const groups = new Map<string, DealRow[]>();
  for (const d of rows) (groups.get(d.owner) ?? groups.set(d.owner, []).get(d.owner)!).push(d);
  return [...groups.entries()].map(([owner, deals]) => ({ owner, deals })).sort((a, b) => b.deals.length - a.deals.length || a.owner.localeCompare(b.owner));
}

/** Clicking a column: the same column flips direction; a new one starts biggest, newest or most urgent first for numbers and dates. */
export function nextSort(f: Filters, key: SortKey): Pick<Filters, "sort" | "dir"> {
  if (f.sort === key) return { sort: key, dir: f.dir === "asc" ? "desc" : "asc" };
  return { sort: key, dir: ["acv", "lastTouchAt", "createdAt", "daysInStage", "urgency", "untouched", "lostOn"].includes(key) ? "desc" : "asc" };
}

export type Option = { value: string; label: string; count: number };

/** Each picker option with how many deals it would show given the other filters, as in HubSpot. */
export function pickerOptions(deals: DealRow[], f: Filters) {
  const base = deals.filter((d) => inView(d, f.view));
  const without = (k: keyof Filters) => base.filter((d) => matches(d, f, k));
  const forOwners = without("owners");
  const forStages = without("stages");
  const forSources = without("sources");
  const forWarns = without("warns");
  const forStates = without("rstates");
  const flagsHere = (Object.keys(FLAG_LABELS) as Flag[]).filter((fl) => base.some((d) => warningsIn(d, f.view).includes(fl)));
  const warns: Option[] = [
    { value: "any", label: "Any warning", count: forWarns.filter((d) => warningsIn(d, f.view).length > 0).length },
    ...flagsHere.map((fl) => ({ value: fl, label: FLAG_LABELS[fl], count: forWarns.filter((d) => warningsIn(d, f.view).includes(fl)).length })),
  ];
  // Every deal in Needs attention has a warning, so "No warnings" only makes sense elsewhere.
  if (f.view !== "attention") warns.push({ value: "none", label: "No warnings", count: forWarns.filter((d) => warningsIn(d, f.view).length === 0).length });
  const states: [Reconnect["state"], string][] = [
    ["due", "Due now"],
    ["upcoming", "Coming up"],
    ["reconnected", "Reconnected"],
    ["expired", "Dropped off"],
  ];
  return {
    owners: [...new Set(base.map((d) => d.owner))].sort().map((o) => ({ value: o, label: o, count: forOwners.filter((d) => d.owner === o).length })),
    stages: ALL_STAGES.filter((s) => base.some((d) => d.stage === s)).map((s) => ({ value: s, label: base.find((d) => d.stage === s)!.stageLabel, count: forStages.filter((d) => d.stage === s).length })),
    sources: [
      ...[...new Set(base.map((d) => d.source).filter((s): s is string => s !== null))].sort().map((s) => ({ value: s, label: s, count: forSources.filter((d) => d.source === s).length })),
      { value: "none", label: "No source", count: forSources.filter((d) => d.source === null).length },
    ],
    warns,
    rstates: states.map(([value, label]) => ({ value, label, count: forStates.filter((d) => d.reconnect?.state === value).length })),
  };
}

export function dealsCsv(rows: DealRow[]): string {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    // Quote anything with a comma, quote or line break, and stop spreadsheets reading a leading = + - @ as a formula.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const head = ["Deal", "Company", "Stage", "Owner", "Deal source", "ACV", "Created", "Last touch", "Days since touch", "Last activity", "Days in stage", "Next step", "Warnings", "What to do", "Lost reason", "Resurfaces"];
  const body = rows.map((d) =>
    [
      d.name,
      d.company,
      d.stageLabel,
      d.owner,
      d.source,
      d.acv,
      d.createdAt,
      d.lastTouchAt,
      d.daysSinceTouch,
      d.lastTouchText,
      d.daysInStage,
      d.nextStep,
      d.flags.map((fl) => FLAG_LABELS[fl] ?? fl).join("; "),
      d.fixes.map((x) => x.fix).join(" "),
      d.lostReason,
      d.reconnect?.resurfaceOn,
    ]
      .map(cell)
      .join(","),
  );
  return [head.join(","), ...body].join("\n");
}

