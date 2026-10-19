"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { FilterBar, FilterDates, FilterSelect, MultiPick } from "@/components/filter-bar";
import { Pagination, usePages } from "@/components/pagination";
import { applyFilters, dealsCsv, DEFAULT_FILTERS, filterCount, nextSort, pickerOptions, readFilters, writeFilters, type DealRow, type Filters, type SortKey } from "@/lib/deal-filters";
import { money, shortDate } from "@/lib/format";
import styles from "./accounts.module.css";

export type { DealRow };

export function DealTable({ deals, touchLevels }: { deals: DealRow[]; touchLevels: [number, number, number] }) {
  const params = useSearchParams();
  const [f, setF] = useState<Filters>(() => readFilters(new URLSearchParams(params.toString())));
  const set = (patch: Partial<Filters>) => {
    setF((prev) => ({ ...prev, ...patch }));
  };

  // Keep the filters in the address, so a filtered view can be bookmarked or shared.
  useEffect(() => {
    const next = `/accounts${writeFilters(f)}`;
    if (next !== window.location.pathname + window.location.search) window.history.replaceState(null, "", next);
  }, [f]);

  const shown = useMemo(() => applyFilters(deals, f), [deals, f]);
  const paged = usePages(shown, writeFilters(f));
  const options = useMemo(() => pickerOptions(deals, f), [deals, f]);
  const active = writeFilters({ ...f, sort: DEFAULT_FILTERS.sort, dir: DEFAULT_FILTERS.dir }) !== "";
  const clear = () => set({ ...DEFAULT_FILTERS, sort: f.sort, dir: f.dir });

  // A plain function (not a component), so the header buttons keep focus when sorting.
  const th = (k: SortKey, children: React.ReactNode, num?: boolean) => (
    <th key={k} aria-sort={f.sort === k ? (f.dir === "asc" ? "ascending" : "descending") : "none"} style={num ? { textAlign: "right" } : undefined}>
      <button type="button" className={styles.sort} onClick={() => set(nextSort(f, k))}>
        {children}
        <span aria-hidden="true" className={f.sort === k ? styles.arrowOn : styles.arrow}>
          {f.sort === k && f.dir === "desc" ? "↓" : "↑"}
        </span>
      </button>
    </th>
  );

  function download() {
    const blob = new Blob([dealsCsv(shown)], { type: "text/csv;charset=utf-8" });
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

      <FilterBar search={f.q} onSearch={(q) => set({ q })} searchLabel="Search deal or company" count={filterCount(f)} onClear={active ? clear : null}>
        <MultiPick label="Owner" options={options.owners} chosen={f.owners} onChange={(owners) => set({ owners })} />
        <MultiPick label="Stage" options={options.stages} chosen={f.stages} onChange={(stages) => set({ stages })} />
        <FilterSelect label="Status" value={f.status} onChange={(status) => set({ status })} options={[["all", "All"], ["open", "Open"], ["won", "Won"], ["lost", "Lost"]]} />
        <FilterSelect
          label="Last touch"
          value={f.touch}
          onChange={(touch) => set({ touch })}
          options={[["any", "Any time"], ["3", "Over 3 days ago"], ["7", "Over 7 days ago"], ["10", "Over 10 days ago"], ["never", "Never"]]}
        />
        <FilterSelect label="Amount" value={f.amount} onChange={(amount) => set({ amount })} options={[["any", "Any"], ["set", "Has amount"], ["missing", "No amount"]]} />
        <FilterSelect label="Warnings" value={f.flag} onChange={(flag) => set({ flag })} options={[["any", "Any"], ["yes", "Has warnings"], ["no", "No warnings"]]} />
        <FilterDates label="Created" from={f.from} to={f.to} onChange={(from, to) => set({ from, to })} />
      </FilterBar>

      <div className="table-scroll">
        <table className={`${styles.table} phone-cards sortable-head`}>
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
            {paged.rows.map((d) => (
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
                <td data-label="Stage">
                  <div>
                    <span className={`${styles.stage} ${styles[`stage_${d.stage}`] ?? ""}`}>{d.stageLabel}</span>
                    {d.timingLabel && d.open && <span className="muted small" style={{ display: "block", marginTop: 2 }}>{d.timingLabel}</span>}
                  </div>
                </td>
                <td data-label="Owner" style={{ whiteSpace: "nowrap" }}>{d.owner}</td>
                <td data-label="ACV" style={{ textAlign: "right", whiteSpace: "nowrap" }}>{d.acv === null ? <span className="muted">No amount</span> : money(d.acv)}</td>
                <td data-label="Created" style={{ whiteSpace: "nowrap" }}>{d.createdAt ? shortDate(d.createdAt) : ""}</td>
                <td data-label="Last touch">
                  <div className={styles.lastTouch}>
                    <span style={{ whiteSpace: "nowrap" }}>
                      {d.lastTouchAt ? shortDate(d.lastTouchAt) : null}{" "}
                      <span className={d.open && (d.touchLevel || !d.lastTouchAt) ? `level level-${d.lastTouchAt ? d.touchLevel : 3}` : "level"} title={d.open && d.touchLevel ? `No touch for over ${touchLevels[d.touchLevel - 1]} days` : undefined}>
                        {!d.lastTouchAt ? "Never" : d.daysSinceTouch === 0 ? "today" : `${d.daysSinceTouch}d`}
                      </span>
                    </span>
                    {d.lastTouchText && (
                      <span className="one-line muted small" title={d.lastTouchText}>
                        {d.lastTouchText}
                      </span>
                    )}
                  </div>
                </td>
                <td data-label="Next step" className={d.nextStep || !d.open ? undefined : "warn"} style={{ whiteSpace: "nowrap" }}>{d.nextStep ?? (d.open ? "None scheduled" : "Closed")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && (
          <p className="muted" style={{ padding: "16px 4px" }}>
            No deals match these filters.{" "}
            <button type="button" className="btn-link" onClick={clear}>
              Clear filters
            </button>
          </p>
        )}
      </div>
      <Pagination paged={paged} label="Deals" />
      <p className="muted small">
        Last touch is the latest call, email or meeting on the deal, its contacts or its company (Pacific dates). Highlighted
        when an open deal hasn&apos;t been touched for over {touchLevels[0]}, {touchLevels[1]} or {touchLevels[2]} days. ACV is the
        HubSpot Amount (monthly fee) times 12.
      </p>
    </section>
  );
}
