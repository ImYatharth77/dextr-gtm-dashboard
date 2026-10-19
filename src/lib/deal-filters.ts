// The Accounts deal list's filters, sort and CSV, as plain functions so the
// rules are unit-tested (deal-filters.test.ts). Filters live in the address
// bar, so a filtered view can be bookmarked or shared.

import { ALL_STAGES } from "@/lib/forecast/engine";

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
  createdAt: string | null; // YYYY-MM-DD, Pacific
  lastTouchAt: string | null; // YYYY-MM-DD, Pacific
  /** "Email: Pricing follow-up, Divya", tidied to one line. */
  lastTouchText: string | null;
  daysSinceTouch: number | null;
  touchLevel: 0 | 1 | 2 | 3;
  nextStep: string | null;
  flags: string[];
  timingLabel: string | null;
};

export type SortKey = "name" | "stage" | "owner" | "acv" | "createdAt" | "lastTouchAt" | "nextStep";
export type Filters = {
  q: string;
  owners: string[];
  stages: string[];
  status: "all" | "open" | "won" | "lost";
  touch: "any" | "3" | "7" | "10" | "never";
  amount: "any" | "set" | "missing";
  flag: "any" | "yes" | "no";
  from: string;
  to: string;
  sort: SortKey;
  dir: "asc" | "desc";
};

export const DEFAULT_FILTERS: Filters = { q: "", owners: [], stages: [], status: "all", touch: "any", amount: "any", flag: "any", from: "", to: "", sort: "name", dir: "asc" };
const SORT_KEYS = ["name", "stage", "owner", "acv", "createdAt", "lastTouchAt", "nextStep"] as const;

/** Filters from the address bar. Anything unknown or malformed falls back to the default. */
export function readFilters(p: URLSearchParams): Filters {
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T) => (allowed.includes(p.get(key) as T) ? (p.get(key) as T) : fallback);
  const list = (key: string) => (p.get(key) ? p.get(key)!.split(",").filter(Boolean) : []);
  const date = (key: string) => (/^\d{4}-\d{2}-\d{2}$/.test(p.get(key) ?? "") ? p.get(key)! : "");
  return {
    q: p.get("q") ?? "",
    owners: list("owner"),
    stages: list("stage"),
    status: pick("status", ["all", "open", "won", "lost"] as const, "all"),
    touch: pick("touch", ["any", "3", "7", "10", "never"] as const, "any"),
    amount: pick("amount", ["any", "set", "missing"] as const, "any"),
    flag: pick("flag", ["any", "yes", "no"] as const, "any"),
    from: date("from"),
    to: date("to"),
    sort: pick("sort", SORT_KEYS, "name"),
    dir: pick("dir", ["asc", "desc"] as const, "asc"),
  };
}

/** The address-bar query for these filters ("" when everything is default). */
export function writeFilters(f: Filters): string {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.owners.length) p.set("owner", f.owners.join(","));
  if (f.stages.length) p.set("stage", f.stages.join(","));
  for (const k of ["status", "touch", "amount", "flag", "sort", "dir"] as const) if (f[k] !== DEFAULT_FILTERS[k]) p.set(k, f[k]);
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** How many filters are set (search and sort don't count). */
export function filterCount(f: Filters): number {
  return (f.owners.length ? 1 : 0) + (f.stages.length ? 1 : 0) + (f.from || f.to ? 1 : 0) + (["status", "touch", "amount", "flag"] as const).filter((k) => f[k] !== DEFAULT_FILTERS[k]).length;
}

export function matches(d: DealRow, f: Filters): boolean {
  const q = f.q.trim().toLowerCase();
  if (q && !d.name.toLowerCase().includes(q) && !(d.company ?? "").toLowerCase().includes(q)) return false;
  if (f.owners.length && !f.owners.includes(d.owner)) return false;
  if (f.stages.length && !f.stages.includes(d.stage)) return false;
  if (f.status === "open" && !d.open) return false;
  if (f.status === "won" && d.stage !== "closed_won") return false;
  if (f.status === "lost" && d.stage !== "closed_lost") return false;
  if (f.touch === "never" && d.daysSinceTouch !== null) return false;
  // "Over N days ago" includes deals never touched.
  if (f.touch !== "any" && f.touch !== "never" && d.daysSinceTouch !== null && d.daysSinceTouch <= Number(f.touch)) return false;
  if (f.amount === "set" && d.acv === null) return false;
  if (f.amount === "missing" && d.acv !== null) return false;
  if (f.flag === "yes" && !d.flags.length) return false;
  if (f.flag === "no" && d.flags.length) return false;
  if (f.from && (!d.createdAt || d.createdAt < f.from)) return false;
  if (f.to && (!d.createdAt || d.createdAt > f.to)) return false;
  return true;
}

/** Blank values (no amount, never touched) go last whichever way the column is sorted. */
function blanksLast(a: DealRow, b: DealRow, key: SortKey): number {
  const blank = (v: unknown) => (v === null || v === "" ? 1 : 0);
  return key === "acv" || key === "createdAt" || key === "lastTouchAt" || key === "nextStep" ? blank(a[key]) - blank(b[key]) : 0;
}

function compare(a: DealRow, b: DealRow, key: SortKey): number {
  switch (key) {
    case "stage":
      return ALL_STAGES.indexOf(a.stage as never) - ALL_STAGES.indexOf(b.stage as never);
    case "acv":
      return (a.acv ?? 0) - (b.acv ?? 0);
    case "createdAt":
    case "lastTouchAt":
    case "nextStep":
      return (a[key] ?? "").localeCompare(b[key] ?? "");
    default:
      return a[key].localeCompare(b[key], "en", { sensitivity: "base" });
  }
}

/** The deals these filters show, sorted, ties broken by name. */
export function applyFilters(deals: DealRow[], f: Filters): DealRow[] {
  return deals
    .filter((d) => matches(d, f))
    .sort((a, b) => blanksLast(a, b, f.sort) || compare(a, b, f.sort) * (f.dir === "asc" ? 1 : -1) || a.name.localeCompare(b.name));
}

/** Clicking a column: the same column flips direction; a new one starts biggest or newest first for numbers and dates. */
export function nextSort(f: Filters, key: SortKey): Pick<Filters, "sort" | "dir"> {
  if (f.sort === key) return { sort: key, dir: f.dir === "asc" ? "desc" : "asc" };
  return { sort: key, dir: key === "acv" || key === "lastTouchAt" || key === "createdAt" ? "desc" : "asc" };
}

/** Each picker option with how many deals it would show given the other filters, as in HubSpot. */
export function pickerOptions(deals: DealRow[], f: Filters) {
  const forOwners = deals.filter((d) => matches(d, { ...f, owners: [] }));
  const forStages = deals.filter((d) => matches(d, { ...f, stages: [] }));
  return {
    owners: [...new Set(deals.map((d) => d.owner))].sort().map((o) => ({ value: o, label: o, count: forOwners.filter((d) => d.owner === o).length })),
    stages: ALL_STAGES.filter((s) => deals.some((d) => d.stage === s)).map((s) => ({ value: s, label: deals.find((d) => d.stage === s)!.stageLabel, count: forStages.filter((d) => d.stage === s).length })),
  };
}

export function dealsCsv(rows: DealRow[]): string {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    // Quote anything with a comma, quote or line break, and stop spreadsheets reading a leading = + - @ as a formula.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const head = ["Deal", "Company", "Stage", "Owner", "ACV", "Created", "Last touch", "Days since touch", "Last activity", "Next step", "Warnings"];
  const body = rows.map((d) => [d.name, d.company, d.stageLabel, d.owner, d.acv, d.createdAt, d.lastTouchAt, d.daysSinceTouch, d.lastTouchText, d.nextStep, d.flags.join("; ")].map(cell).join(","));
  return [head.join(","), ...body].join("\n");
}
