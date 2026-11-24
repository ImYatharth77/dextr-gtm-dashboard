"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { FilterBar, FilterSelect, MultiPick, type PickOption } from "@/components/filter-bar";
import { InfoTip } from "@/components/info-tip";
import { Pagination, usePages } from "@/components/pagination";

export type DealRow = {
  id: number;
  name: string;
  owner: string;
  stage: string;
  /** HubSpot's Deal Source, or null when not set. */
  source: string | null;
  acv: string;
  noAmount: boolean;
  entered: string;
  days: number | null;
  timing: string; // engine key, e.g. "on_pace"
  timingLabel: string;
  chance: string;
  probability: string;
  expected: string;
  ceiling: string;
};

// Timing statuses as the picker shows them; both early stages are one choice.
const TIMINGS: { key: string; label: string; matches: (timing: string) => boolean }[] = [
  { key: "on_pace", label: "On pace", matches: (t) => t === "on_pace" },
  { key: "first_week_next_month", label: "First week next month", matches: (t) => t === "first_week_next_month" },
  { key: "past_pace", label: "Past pace", matches: (t) => t === "past_pace" },
  { key: "stalled", label: "Stalled", matches: (t) => t === "stalled" },
  { key: "later_next_month", label: "Later next month", matches: (t) => t === "later_next_month" },
  { key: "pushed_inactive", label: "Pushed / inactive", matches: (t) => t === "pushed_inactive" },
  { key: "early", label: "Early stage", matches: (t) => t.startsWith("early_") },
];

type Filters = { q: string; owners: string[]; stages: string[]; sources: string[]; timings: string[]; amount: "any" | "set" | "missing" };
const NONE: Filters = { q: "", owners: [], stages: [], sources: [], timings: [], amount: "any" };
type Pick = "owners" | "stages" | "sources" | "timings";
/** The Deal source choice for deals without one. */
const NO_SOURCE = "none";

function matches(r: DealRow, f: Filters, skip?: Pick): boolean {
  const q = f.q.trim().toLowerCase();
  if (q && !r.name.toLowerCase().includes(q)) return false;
  if (skip !== "owners" && f.owners.length && !f.owners.includes(r.owner)) return false;
  if (skip !== "stages" && f.stages.length && !f.stages.includes(r.stage)) return false;
  if (skip !== "sources" && f.sources.length && !f.sources.includes(r.source ?? NO_SOURCE)) return false;
  if (skip !== "timings" && f.timings.length && !TIMINGS.some((t) => f.timings.includes(t.key) && t.matches(r.timing))) return false;
  if (f.amount === "set" && r.noAmount) return false;
  if (f.amount === "missing" && !r.noAmount) return false;
  return true;
}

export function OpenDeals({ rows, missingAmount, howCounted }: { rows: DealRow[]; missingAmount: string; howCounted: React.ReactNode }) {
  const [f, setF] = useState<Filters>(NONE);
  const set = (patch: Partial<Filters>) => setF((prev) => ({ ...prev, ...patch }));
  const shown = useMemo(() => rows.filter((r) => matches(r, f)), [rows, f]);
  const paged = usePages(shown, JSON.stringify(f));

  const options = (skip: Pick, values: { value: string; label: string; test: (r: DealRow) => boolean }[]): PickOption[] => {
    const base = rows.filter((r) => matches(r, f, skip));
    return values.map((v) => ({ value: v.value, label: v.label, count: base.filter(v.test).length }));
  };
  const unique = (key: "owner" | "stage") => [...new Set(rows.map((r) => r[key]))];
  const ownerOptions = options("owners", unique("owner").sort().map((o) => ({ value: o, label: o, test: (r) => r.owner === o })));
  const stageOptions = options("stages", unique("stage").map((s) => ({ value: s, label: s, test: (r) => r.stage === s })));
  const sourceOptions = options("sources", [
    ...[...new Set(rows.map((r) => r.source).filter((s): s is string => s !== null))].sort().map((s) => ({ value: s, label: s, test: (r: DealRow) => r.source === s })),
    { value: NO_SOURCE, label: "No source", test: (r: DealRow) => r.source === null },
  ]);
  const timingOptions = options("timings", TIMINGS.filter((t) => rows.some((r) => t.matches(r.timing))).map((t) => ({ value: t.key, label: t.label, test: (r) => t.matches(r.timing) })));
  const count = (f.owners.length ? 1 : 0) + (f.stages.length ? 1 : 0) + (f.sources.length ? 1 : 0) + (f.timings.length ? 1 : 0) + (f.amount !== "any" ? 1 : 0);
  const noAmount = rows.filter((r) => r.noAmount).length;

  return (
    <section className="section">
      <div className="card-head">
        <h2>Open deals and their timing</h2>
        <InfoTip>{howCounted}</InfoTip>
      </div>
      <div className="muted" aria-live="polite">
        {shown.length === rows.length ? `${rows.length} open deals.` : `${shown.length} of ${rows.length} open deals shown.`}
        {noAmount > 0 && (
          <>
            {" "}
            {noAmount} {noAmount === 1 ? "has" : "have"} no amount in HubSpot and {noAmount === 1 ? "is" : "are"} counted at {missingAmount} (marked{" "}
            <span className="no-amount-mark" aria-hidden="true">
              ◦
            </span>
            ).{" "}
            {f.amount !== "missing" && (
              <button type="button" className="btn-link" onClick={() => set({ amount: "missing" })}>
                Show them
              </button>
            )}
          </>
        )}
      </div>
      <FilterBar search={f.q} onSearch={(q) => set({ q })} searchLabel="Search deals" count={count} onClear={count || f.q ? () => setF(NONE) : null}>
        <MultiPick label="Owner" options={ownerOptions} chosen={f.owners} onChange={(owners) => set({ owners })} />
        <MultiPick label="Stage" options={stageOptions} chosen={f.stages} onChange={(stages) => set({ stages })} />
        <MultiPick label="Deal source" options={sourceOptions} chosen={f.sources} onChange={(sources) => set({ sources })} />
        <MultiPick label="Timing" options={timingOptions} chosen={f.timings} onChange={(timings) => set({ timings })} />
        <FilterSelect label="Amount" value={f.amount} onChange={(amount) => set({ amount })} options={[["any", "Any"], ["set", "Has amount"], ["missing", "No amount"]]} />
      </FilterBar>
      <div className="table-scroll">
        <table className="num-table phone-cards">
          <thead>
            <tr>
              <th>Deal</th>
              <th className="left">Owner</th>
              <th className="left">Stage</th>
              <th>ACV</th>
              <th>Entered stage</th>
              <th>Days in stage</th>
              <th className="left">Timing status</th>
              <th>Lands this month</th>
              <th>Stage probability</th>
              <th>Expected</th>
              <th>Ceiling</th>
            </tr>
          </thead>
          <tbody>
            {paged.rows.map((r) => (
              <tr key={r.id}>
                <td style={{ whiteSpace: "normal", minWidth: 220 }}>
                  <Link href={`/deals?deal=${r.id}`}>{r.name}</Link>
                </td>
                <td data-label="Owner" className="left">{r.owner}</td>
                <td data-label="Stage" className="left">{r.stage}</td>
                <td data-label="ACV" title={r.noAmount ? `No amount in HubSpot; counted at ${missingAmount}` : undefined}>
                  <span>
                    {r.noAmount && (
                      <span className="no-amount-mark">
                        ◦<span className="sr-only"> No amount, estimated:</span>
                      </span>
                    )}
                    {r.acv}
                  </span>
                </td>
                <td data-label="Entered stage">{r.entered}</td>
                <td data-label="Days in stage">{r.days ?? ""}</td>
                <td data-label="Timing status" className="left">
                  <span className={`pill pill-${r.timing}`}>{r.timingLabel}</span>
                </td>
                <td data-label="Lands this month">{r.chance}</td>
                <td data-label="Stage probability">{r.probability}</td>
                <td data-label="Expected" className="strong">{r.expected}</td>
                <td data-label="Ceiling">{r.ceiling}</td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={11} className="muted" style={{ textAlign: "left" }}>
                  No open deals match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination paged={paged} label="Open deals" />
    </section>
  );
}
