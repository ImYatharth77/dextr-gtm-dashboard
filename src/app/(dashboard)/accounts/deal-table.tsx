"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { shortDate } from "@/lib/format";
import styles from "./accounts.module.css";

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
  lastTouchType: string | null;
  daysSinceTouch: number | null;
  touchLevel: 0 | 1 | 2 | 3;
  nextStep: string | null;
  flags: string[];
  timingLabel: string | null;
};

type SortKey = "name" | "stage" | "owner" | "acv" | "createdAt" | "lastTouchAt" | "nextStep";
type Filters = {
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

const DEFAULTS: Filters = { q: "", owners: [], stages: [], status: "all", touch: "any", amount: "any", flag: "any", from: "", to: "", sort: "name", dir: "asc" };
const STAGE_ORDER = ["qualified_opp", "demo_scheduled", "demo_held", "negotiations", "contract_sent", "closed_won", "closed_lost"];
const TOUCH_STYLE = [{}, { background: "#fbe7c6", color: "#4a2a0e" }, { background: "#f8d3b9", color: "#4a1e05" }, { background: "#eab0a8", color: "#4a0f0a" }];
const PAGE = 100;

function readFilters(p: URLSearchParams): Filters {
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
    sort: pick("sort", ["name", "stage", "owner", "acv", "createdAt", "lastTouchAt", "nextStep"] as const, "name"),
    dir: pick("dir", ["asc", "desc"] as const, "asc"),
  };
}

function writeFilters(f: Filters): string {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.owners.length) p.set("owner", f.owners.join(","));
  if (f.stages.length) p.set("stage", f.stages.join(","));
  for (const k of ["status", "touch", "amount", "flag", "sort", "dir"] as const) if (f[k] !== DEFAULTS[k]) p.set(k, f[k]);
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  const s = p.toString();
  return s ? `?${s}` : "";
}

function matches(d: DealRow, f: Filters): boolean {
  const q = f.q.trim().toLowerCase();
  if (q && !d.name.toLowerCase().includes(q) && !(d.company ?? "").toLowerCase().includes(q)) return false;
  if (f.owners.length && !f.owners.includes(d.owner)) return false;
  if (f.stages.length && !f.stages.includes(d.stage)) return false;
  if (f.status === "open" && !d.open) return false;
  if (f.status === "won" && d.stage !== "closed_won") return false;
  if (f.status === "lost" && d.stage !== "closed_lost") return false;
  if (f.touch === "never" && d.daysSinceTouch !== null) return false;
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
      return STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage);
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

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

function csv(rows: DealRow[]): string {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["Deal", "Company", "Stage", "Owner", "ACV", "Created", "Last touch", "Days since touch", "Next step", "Flags"];
  const body = rows.map((d) => [d.name, d.company, d.stageLabel, d.owner, d.acv, d.createdAt, d.lastTouchAt, d.daysSinceTouch, d.nextStep, d.flags.join("; ")].map(cell).join(","));
  return [head.join(","), ...body].join("\n");
}

// A button that opens a list of checkboxes. Closes on Escape or a click outside.
function MultiPick({ label, options, chosen, onChange }: { label: string; options: { value: string; label: string; count: number }[]; chosen: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const summary = chosen.length === 0 ? "All" : chosen.length === 1 ? (options.find((o) => o.value === chosen[0])?.label ?? chosen[0]) : `${chosen.length} chosen`;
  return (
    <div className={styles.pick} ref={box}>
      <button type="button" className={chosen.length ? `${styles.pickButton} ${styles.pickActive}` : styles.pickButton} aria-expanded={open} aria-haspopup="true" aria-label={`${label}: ${summary}`} onClick={() => setOpen(!open)}>
        <span className={styles.pickLabel}>{label}</span>
        <span>{summary}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className={styles.menu} role="group" aria-label={label}>
          {options.map((o) => (
            <label key={o.value} className={styles.option}>
              <input type="checkbox" checked={chosen.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...chosen, o.value] : chosen.filter((c) => c !== o.value))} />
              <span>{o.label}</span>
              <span className="muted small">{o.count}</span>
            </label>
          ))}
          {chosen.length > 0 && (
            <button type="button" className="btn-link" style={{ minHeight: 36, padding: "4px 10px" }} onClick={() => onChange([])}>
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <label className={value !== options[0][0] ? `${styles.select} ${styles.pickActive}` : styles.select}>
      <span className={styles.pickLabel}>{label}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

export function DealTable({ deals, touchLevels }: { deals: DealRow[]; touchLevels: [number, number, number] }) {
  const params = useSearchParams();
  const [f, setF] = useState<Filters>(() => readFilters(new URLSearchParams(params.toString())));
  const [limit, setLimit] = useState(PAGE);
  const [showFilters, setShowFilters] = useState(false); // phones only
  const set = (patch: Partial<Filters>) => {
    setF((prev) => ({ ...prev, ...patch }));
    setLimit(PAGE);
  };

  // Keep the filters in the address, so a filtered view can be bookmarked or shared.
  useEffect(() => {
    const next = `/accounts${writeFilters(f)}`;
    if (next !== window.location.pathname + window.location.search) window.history.replaceState(null, "", next);
  }, [f]);

  const shown = useMemo(() => {
    const rows = deals.filter((d) => matches(d, f));
    rows.sort((a, b) => blanksLast(a, b, f.sort) || compare(a, b, f.sort) * (f.dir === "asc" ? 1 : -1) || a.name.localeCompare(b.name));
    return rows;
  }, [deals, f]);

  // Each option's count respects the other filters, as in HubSpot.
  const forOwners = deals.filter((d) => matches(d, { ...f, owners: [] }));
  const forStages = deals.filter((d) => matches(d, { ...f, stages: [] }));
  const ownerOptions = [...new Set(deals.map((d) => d.owner))].sort().map((o) => ({ value: o, label: o, count: forOwners.filter((d) => d.owner === o).length }));
  const stageOptions = STAGE_ORDER.filter((s) => deals.some((d) => d.stage === s)).map((s) => ({ value: s, label: deals.find((d) => d.stage === s)!.stageLabel, count: forStages.filter((d) => d.stage === s).length }));
  const active = writeFilters({ ...f, sort: DEFAULTS.sort, dir: DEFAULTS.dir }) !== "";
  const filterCount =
    (f.owners.length ? 1 : 0) + (f.stages.length ? 1 : 0) + (f.from || f.to ? 1 : 0) + (["status", "touch", "amount", "flag"] as const).filter((k) => f[k] !== DEFAULTS[k]).length;

  const sortBy = (key: SortKey) => set(f.sort === key ? { dir: f.dir === "asc" ? "desc" : "asc" } : { sort: key, dir: key === "acv" || key === "lastTouchAt" || key === "createdAt" ? "desc" : "asc" });
  // A plain function (not a component), so the header buttons keep focus when sorting.
  const th = (k: SortKey, children: React.ReactNode, num?: boolean) => (
    <th key={k} aria-sort={f.sort === k ? (f.dir === "asc" ? "ascending" : "descending") : "none"} style={num ? { textAlign: "right" } : undefined}>
      <button type="button" className={styles.sort} onClick={() => sortBy(k)}>
        {children}
        <span aria-hidden="true" className={f.sort === k ? styles.arrowOn : styles.arrow}>
          {f.sort === k && f.dir === "desc" ? "↓" : "↑"}
        </span>
      </button>
    </th>
  );

  function download() {
    const blob = new Blob([csv(shown)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `dextr-deals-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <section className="section" style={{ gap: 16 }}>
      <div className={styles.head}>
        <h1>Deals</h1>
        <div className={styles.headRight}>
          <span className="muted" aria-live="polite">
            {shown.length === deals.length ? `${deals.length} deals` : `${shown.length} of ${deals.length} deals`}
          </span>
          <button type="button" className="btn btn-outline" onClick={download} disabled={!shown.length}>
            Download CSV
          </button>
        </div>
      </div>

      <div className={styles.toolbar} data-open={showFilters}>
        <label className={styles.search}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <span className="sr-only">Search deals</span>
          <input type="search" placeholder="Search deal or company" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        </label>
        <button type="button" className={filterCount ? `${styles.filterToggle} ${styles.pickActive}` : styles.filterToggle} aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>
          Filters{filterCount ? ` (${filterCount})` : ""}
        </button>
        <MultiPick label="Owner" options={ownerOptions} chosen={f.owners} onChange={(owners) => set({ owners })} />
        <MultiPick label="Stage" options={stageOptions} chosen={f.stages} onChange={(stages) => set({ stages })} />
        <Select label="Status" value={f.status} onChange={(status) => set({ status })} options={[["all", "All"], ["open", "Open"], ["won", "Won"], ["lost", "Lost"]]} />
        <Select
          label="Last touch"
          value={f.touch}
          onChange={(touch) => set({ touch })}
          options={[["any", "Any time"], ["3", "Over 3 days ago"], ["7", "Over 7 days ago"], ["10", "Over 10 days ago"], ["never", "Never"]]}
        />
        <Select label="Amount" value={f.amount} onChange={(amount) => set({ amount })} options={[["any", "Any"], ["set", "Has amount"], ["missing", "No amount"]]} />
        <Select label="Warnings" value={f.flag} onChange={(flag) => set({ flag })} options={[["any", "Any"], ["yes", "Has warnings"], ["no", "No warnings"]]} />
        <label className={`${styles.select} ${styles.dates}${f.from || f.to ? ` ${styles.pickActive}` : ""}`}>
          <span className={styles.pickLabel}>Created</span>
          <input type="date" aria-label="Created on or after" value={f.from} max={f.to || undefined} onChange={(e) => set({ from: e.target.value })} />
          <span className="muted">–</span>
          <input type="date" aria-label="Created on or before" value={f.to} min={f.from || undefined} onChange={(e) => set({ to: e.target.value })} />
        </label>
        {active && (
          <button type="button" className="btn-link" onClick={() => set({ ...DEFAULTS, sort: f.sort, dir: f.dir })}>
            Clear filters
          </button>
        )}
      </div>

      <div className="table-scroll">
        <table className={styles.table}>
          <thead>
            <tr>
              {th("name", "Deal")}
              {th("stage", "Stage")}
              {th("owner", "Owner")}
              {th("acv", "ACV", true)}
              {th("createdAt", "Created")}
              {th("lastTouchAt", "Last touch")}
              {th("nextStep", "Next step")}
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, limit).map((d) => (
              <tr key={d.id}>
                <td>
                  <div className={styles.dealCell}>
                    <Link href={`/accounts?deal=${d.id}`} className={styles.dealLink}>
                      {d.name}
                    </Link>
                    {d.company && d.company !== d.name && <span className="muted small">{d.company}</span>}
                    {d.flags.length > 0 && <span className="warn small">{d.flags.join(", ")}</span>}
                  </div>
                </td>
                <td>
                  <span className={`${styles.stage} ${styles[`stage_${d.stage}`] ?? ""}`}>{d.stageLabel}</span>
                  {d.timingLabel && d.open && <span className="muted small" style={{ display: "block", marginTop: 2 }}>{d.timingLabel}</span>}
                </td>
                <td style={{ whiteSpace: "nowrap" }}>{d.owner}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>{d.acv === null ? <span className="muted">No amount</span> : money(d.acv)}</td>
                <td style={{ whiteSpace: "nowrap" }}>{d.createdAt ? shortDate(d.createdAt) : ""}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {d.lastTouchAt ? (
                    <>
                      {shortDate(d.lastTouchAt)}{" "}
                      <span className={styles.days} style={d.open ? TOUCH_STYLE[d.touchLevel] : undefined} title={d.open && d.touchLevel ? `No touch for over ${touchLevels[d.touchLevel - 1]} days` : undefined}>
                        {d.daysSinceTouch === 0 ? "today" : `${d.daysSinceTouch}d`}
                      </span>
                    </>
                  ) : (
                    <span className={styles.days} style={d.open ? TOUCH_STYLE[3] : undefined}>
                      Never
                    </span>
                  )}
                </td>
                <td className={d.nextStep || !d.open ? undefined : "warn"} style={{ whiteSpace: "nowrap" }}>{d.nextStep ?? (d.open ? "None scheduled" : "Closed")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && (
          <p className="muted" style={{ padding: "16px 4px" }}>
            No deals match these filters.{" "}
            <button type="button" className="btn-link" onClick={() => set({ ...DEFAULTS, sort: f.sort, dir: f.dir })}>
              Clear filters
            </button>
          </p>
        )}
      </div>
      {shown.length > limit && (
        <button type="button" className="btn btn-outline" style={{ alignSelf: "center" }} onClick={() => setLimit(limit + PAGE)}>
          Show {Math.min(PAGE, shown.length - limit)} more
        </button>
      )}
      <p className="muted small">
        Last touch is the latest call, email or meeting on the deal, its contacts or its company (Pacific dates). Highlighted
        when an open deal hasn&apos;t been touched for over {touchLevels[0]}, {touchLevels[1]} or {touchLevels[2]} days. ACV is the
        HubSpot Amount (monthly fee) times 12.
      </p>
    </section>
  );
}
