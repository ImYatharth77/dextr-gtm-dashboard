"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Pagination, usePages } from "@/components/pagination";

export type DealRow = {
  id: number;
  name: string;
  owner: string;
  stage: string;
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

const FILTERS: { key: string; label: string; matches: (timing: string) => boolean }[] = [
  { key: "all", label: "All", matches: () => true },
  { key: "on_pace", label: "On pace", matches: (t) => t === "on_pace" },
  { key: "first_week_next_month", label: "First week next month", matches: (t) => t === "first_week_next_month" },
  { key: "past_pace", label: "Past pace", matches: (t) => t === "past_pace" },
  { key: "stalled", label: "Stalled", matches: (t) => t === "stalled" },
  { key: "later_next_month", label: "Later next month", matches: (t) => t === "later_next_month" },
  { key: "pushed_inactive", label: "Pushed / inactive", matches: (t) => t === "pushed_inactive" },
  { key: "early", label: "Early stage", matches: (t) => t.startsWith("early_") },
];

export function OpenDeals({ rows, missingAmountLabel }: { rows: DealRow[]; missingAmountLabel: string }) {
  const [filter, setFilter] = useState("all");
  const shown = useMemo(() => rows.filter((r) => FILTERS.find((f) => f.key === filter)!.matches(r.timing)), [rows, filter]);
  const paged = usePages(shown, filter);

  return (
    <section className="section">
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
        <h2>Open deals and their timing</h2>
        <div className="muted" aria-live="polite">
          {shown.length} of {rows.length} open deals shown
        </div>
      </div>
      <div role="group" aria-label="Timing status" className="chip-row">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" className="chip" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label}
          </button>
        ))}
      </div>
      <div className="table-scroll">
        <table className="num-table">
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
                  <Link href={`/accounts?deal=${r.id}`}>{r.name}</Link>
                </td>
                <td className="left">{r.owner}</td>
                <td className="left">{r.stage}</td>
                <td>
                  {r.acv}
                  {r.noAmount && <span className="flag">{missingAmountLabel}</span>}
                </td>
                <td>{r.entered}</td>
                <td>{r.days ?? ""}</td>
                <td className="left">
                  <span className={`pill pill-${r.timing}`}>{r.timingLabel}</span>
                </td>
                <td>{r.chance}</td>
                <td>{r.probability}</td>
                <td className="strong">{r.expected}</td>
                <td>{r.ceiling}</td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={11} className="muted" style={{ textAlign: "left" }}>
                  No open deals with this timing status.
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
