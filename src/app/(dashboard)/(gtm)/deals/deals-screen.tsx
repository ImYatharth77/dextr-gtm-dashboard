"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { FilterBar, FilterDates, FilterSelect, FilterToggle, MultiPick } from "@/components/filter-bar";
import { InfoTip } from "@/components/info-tip";
import { Pagination, usePages } from "@/components/pagination";
import type { ActivityDeal } from "@/lib/activity/load";
import { FLAG_LABELS } from "@/lib/activity/rigor";
import {
  applyFilters,
  clearFilters,
  dealsCsv,
  filterCount,
  groupByOwner,
  inView,
  nextSort,
  pickerOptions,
  readFilters,
  switchView,
  toRows,
  VIEW_FILTERS,
  writeFilters,
  type DealRow,
  type Filters,
  type SortKey,
  type View,
} from "@/lib/deal-filters";
import { money, shortDate } from "@/lib/format";
import type { RigorSettings } from "@/lib/settings";
import { formatPacificDateTime } from "@/lib/time/pacific";
import { LIST_KEY } from "./back-link";
import { Expanded } from "./deal-activity";
import styles from "./deals.module.css";
import { DueReconnects, plural, ReconnectButton, timing } from "./reconnect";

// Deals: every deal in one place, in three views. Needs attention is the
// open deals with something to fix, grouped by owner, each warning with what
// to do; All deals is the full sortable list; Reconnect is the lost deals
// set to resurface. One filter bar serves all three and lives in the
// address bar, so any view can be bookmarked or shared.

// Needs attention's sorts. Deal, What needs doing and Last activity are also its
// column titles; ACV and days in stage aren't columns, so they're only here.
const ATTENTION_SORTS: [string, string][] = [
  ["urgency:desc", "Most urgent"],
  ["untouched:desc", "Longest untouched"],
  ["acv:desc", "Biggest ACV"],
  ["daysInStage:desc", "Longest in stage"],
  ["name:asc", "Deal name"],
];

const VIEW_LABEL: Record<View, string> = { attention: "Needs attention", all: "All deals", reconnect: "Reconnect" };

type Props = {
  deals: ActivityDeal[];
  companies: [number, string][];
  rigor: RigorSettings;
  myOwnerId: number | null;
  isAdmin: boolean;
};

export function DealsScreen({ deals, companies, rigor, myOwnerId, isAdmin }: Props) {
  const params = useSearchParams();
  const [f, setF] = useState<Filters>(() => readFilters(new URLSearchParams(params.toString())));
  const set = (patch: Partial<Filters>) => setF((prev) => ({ ...prev, ...patch }));
  const [open, setOpen] = useState<number | null>(null);

  // Keep the view and filters in the address, so any of them can be bookmarked or shared.
  useEffect(() => {
    const next = `/deals${writeFilters(f)}`;
    if (next !== window.location.pathname + window.location.search) window.history.replaceState(null, "", next);
    try {
      sessionStorage.setItem(LIST_KEY, next);
    } catch {
      // Storage blocked: "Back to deals" goes to Needs attention.
    }
  }, [f]);

  const rows = useMemo(() => toRows(deals, new Map(companies), rigor), [deals, companies, rigor]);
  const byId = useMemo(() => new Map(deals.map((d) => [d.id, d])), [deals]);
  const shown = useMemo(() => applyFilters(rows, f), [rows, f]);
  // Needs attention pages through its groups in order: the owner with the most to do first.
  const groups = useMemo(() => (f.view === "attention" && !f.flat ? groupByOwner(shown) : null), [shown, f.view, f.flat]);
  const ordered = useMemo(() => (groups ? groups.flatMap((g) => g.deals) : shown), [groups, shown]);
  const options = useMemo(() => pickerOptions(rows, f), [rows, f]);
  const paged = usePages(ordered, writeFilters(f));
  const canEdit = (d: { ownerId: number | null }) => isAdmin || (myOwnerId !== null && d.ownerId === myOwnerId);

  const totals = {
    attention: rows.filter((d) => inView(d, "attention")).length,
    all: rows.length,
    reconnect: rows.filter((d) => inView(d, "reconnect")).length,
  };
  const due = rows.filter((d) => d.reconnect?.state === "due").length;
  const openDeals = rows.filter((d) => d.open).length;
  const inThisView = totals[f.view];
  const filtersSet = filterCount(f);
  const narrowed = shown.length !== inThisView;
  const clear = () => setF(clearFilters(f));
  const has = (k: keyof Filters) => VIEW_FILTERS[f.view].includes(k);
  const [w, x, y] = rigor.touchWarningDays;

  const summary =
    f.view === "attention"
      ? inThisView === 0
        ? `All ${openDeals} open deals look fine.`
        : narrowed
          ? `${shown.length} of the ${inThisView} deals needing attention shown.`
          : `${inThisView} of ${openDeals} open deals need attention. Click a deal for its recent activity.`
      : f.view === "all"
        ? narrowed
          ? `${shown.length} of ${inThisView} deals`
          : `${inThisView} deals`
        : inThisView === 0
          ? "No lost deals have a resurface date yet. Set “Resurface after (days)” on a Closed Lost deal in HubSpot and it appears here."
          : narrowed
            ? `${shown.length} of the ${inThisView} lost deals set to resurface shown.`
            : `${plural(inThisView, "lost deal")} set to resurface: ${due} due now, ${rows.filter((d) => d.reconnect?.state === "upcoming").length} coming up.`;

  function download() {
    const blob = new Blob([dealsCsv(shown)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `dextr-deals-${f.view === "all" ? "all" : f.view === "attention" ? "needs-attention" : "reconnect"}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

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

  // Needs attention's column titles: the same sort buttons, outside a table.
  const sortButton = (k: SortKey, label: string) => (
    <button type="button" className={styles.sort} aria-pressed={f.sort === k} onClick={() => set(nextSort(f, k))} title={k === "untouched" ? "Longest without a touch first" : undefined}>
      {label}
      <span aria-hidden="true" className={f.sort === k ? styles.arrowOn : styles.arrow}>
        {f.sort === k && f.dir === "desc" ? "↓" : "↑"}
      </span>
      {f.sort === k && <span className="sr-only">{f.dir === "desc" ? ", sorted high to low" : ", sorted low to high"}</span>}
    </button>
  );

  const lastTouchBadge = (d: DealRow) => (
    <span
      className={d.open && (d.touchLevel || !d.lastTouchAt) ? `level level-${d.lastTouchAt ? d.touchLevel : 3}` : "level"}
      title={d.open && d.touchLevel ? `No touch for over ${rigor.touchWarningDays[d.touchLevel - 1]} days` : undefined}
    >
      {!d.lastTouchAt ? "Never" : d.daysSinceTouch === 0 ? "today" : `${d.daysSinceTouch}d`}
    </span>
  );

  const empty =
    inThisView > 0 && shown.length === 0 ? (
      <p className="muted" style={{ padding: "16px 4px" }}>
        No deals match these filters.{" "}
        <button type="button" className="btn-link" onClick={clear}>
          Clear filters
        </button>
      </p>
    ) : null;

  return (
    <section className="section" style={{ gap: 16 }}>
      <div className={styles.head}>
        <div className={styles.titleRow}>
          <h1>Deals</h1>
          <InfoTip>
            {f.view === "attention" && (
              <>
                <span>Every open deal with a warning, grouped by owner. The most urgent deal comes first: a missed demo follow-up, then past due, then the longest without a touch.</span>
                <span>
                  A touch is a call, email or meeting logged on the deal, its contacts or its company. Untouched for over {w} days is amber, over {x} orange, over {y} (or never) red. Stuck is over {rigor.stuckDays} days in one stage; past due is over{" "}
                  {rigor.pastDueDaysAfterDemoHeld} days since Demo Held.
                </span>
                <span>A deal marked pushed / inactive isn&apos;t flagged as stuck or past due. Days count on Pacific time. These limits are set on Settings.</span>
              </>
            )}
            {f.view === "all" && (
              <>
                <span>Every deal in the Sales Pipeline. Click a column to sort; click a deal for its full history.</span>
                <span>
                  Last touch is the latest call, email or meeting on the deal, its contacts or its company (Pacific dates). Highlighted when an open deal hasn&apos;t been touched for over {w}, {x} or {y} days. ACV is the HubSpot Amount (monthly fee) times 12.
                </span>
              </>
            )}
            {f.view === "reconnect" && (
              <span>
                A Closed Lost deal with &ldquo;Resurface after (days)&rdquo; set in HubSpot resurfaces that many days after it was lost (Pacific days) and shows at the top of Needs attention for a week. Clicking Reconnect marks it handled; if nobody does, it drops off for good. The
                deal&apos;s owner or an admin can mark it.
              </span>
            )}
          </InfoTip>
        </div>
        <div className={styles.headRight}>
          <button type="button" className="btn btn-outline" onClick={download} disabled={!shown.length}>
            Download CSV
          </button>
        </div>
      </div>

      <div role="tablist" aria-label="Deal views" className={styles.tabs}>
        {(["attention", "all", "reconnect"] as View[]).map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={f.view === v}
            className={styles.tab}
            onClick={() => {
              if (v === f.view) return;
              setOpen(null);
              setF(switchView(f, v));
            }}
          >
            {VIEW_LABEL[v]}
            {v === "reconnect" && due > 0 ? (
              <span className={styles.tabCount} data-due="">
                {due} due
              </span>
            ) : (
              <span className={styles.tabCount}>{totals[v]}</span>
            )}
          </button>
        ))}
      </div>

      <div className="muted" aria-live="polite">
        {summary}
      </div>

      {inThisView > 0 && (
        <FilterBar search={f.q} onSearch={(q) => set({ q })} searchLabel="Search deal or company" count={filtersSet} onClear={filtersSet || f.q ? clear : null}>
          {has("owners") && <MultiPick label="Owner" options={options.owners} chosen={f.owners} onChange={(owners) => set({ owners })} />}
          {has("stages") && <MultiPick label="Stage" options={options.stages} chosen={f.stages} onChange={(stages) => set({ stages })} />}
          {has("sources") && <MultiPick label="Deal source" options={options.sources} chosen={f.sources} onChange={(sources) => set({ sources })} />}
          {has("status") && <FilterSelect label="Status" value={f.status} onChange={(status) => set({ status })} options={[["all", "All"], ["open", "Open"], ["won", "Won"], ["lost", "Lost"]]} />}
          {has("rstates") && <MultiPick label="Status" options={options.rstates} chosen={f.rstates} onChange={(rstates) => set({ rstates })} />}
          {has("warns") && <MultiPick label="Warning" options={options.warns} chosen={f.warns} onChange={(warns) => set({ warns })} />}
          {has("touch") && (
            <FilterSelect
              label="Last touch"
              value={f.touch}
              onChange={(touch) => set({ touch })}
              options={[["any", "Any time"], ["3", "Over 3 days ago"], ["7", "Over 7 days ago"], ["10", "Over 10 days ago"], ["never", "Never"]]}
            />
          )}
          {has("last") && (
            <FilterSelect label="Last activity" value={f.last} onChange={(last) => set({ last })} options={[["any", "Any"], ["call", "Call"], ["email", "Email"], ["meeting", "Meeting"], ["none", "None logged"]]} />
          )}
          {has("amount") && <FilterSelect label="Amount" value={f.amount} onChange={(amount) => set({ amount })} options={[["any", "Any"], ["set", "Has amount"], ["missing", "No amount"]]} />}
          {has("from") && <FilterDates label="Created" from={f.from} to={f.to} onChange={(from, to) => set({ from, to })} />}
          {f.view === "attention" && (
            <>
              <FilterSelect
                label="Sort by"
                value={ATTENTION_SORTS.find(([v]) => v.startsWith(`${f.sort}:`))?.[0] ?? "urgency:desc"}
                onChange={(v) => {
                  const [sort, dir] = v.split(":") as [SortKey, "asc" | "desc"];
                  set({ sort, dir });
                }}
                options={ATTENTION_SORTS}
              />
              <FilterToggle label="Group by owner" checked={!f.flat} onChange={(on) => set({ flat: !on })} />
            </>
          )}
        </FilterBar>
      )}

      {f.view === "attention" && (
        <>
          <DueReconnects deals={rows.filter((d) => (!f.owners.length || f.owners.includes(d.owner)) && (!f.q.trim() || `${d.name} ${d.company ?? ""}`.toLowerCase().includes(f.q.trim().toLowerCase())))} canEdit={canEdit} />
          {shown.length > 0 && (
            <div className={styles.attentionHead} role="group" aria-label="Sort deals">
              <span aria-hidden="true" />
              <span className={styles.headCell}>
                {sortButton("name", "Deal")}
              </span>
              <span className={styles.headCell}>{sortButton("urgency", "What needs doing")}</span>
              <span className={styles.headCell}>{sortButton("untouched", "Last activity")}</span>
            </div>
          )}
          <AttentionList rows={paged.rows} ownerTotal={groups ? new Map(groups.map((g) => [g.owner, g.deals.length])) : null} byId={byId} open={open} setOpen={setOpen} canEdit={canEdit} />
        </>
      )}

      {f.view === "all" && shown.length > 0 && (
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
                      <Link href={`/deals?deal=${d.id}`} className={styles.dealLink}>
                        {d.name}
                      </Link>
                      {d.company && d.company !== d.name && <span className="muted small">{d.company}</span>}
                      {d.flags.length > 0 && <span className="warn small">{d.flags.map((fl) => FLAG_LABELS[fl] ?? fl).join(", ")}</span>}
                    </div>
                  </td>
                  <td data-label="Stage">
                    <div>
                      <span className={`${styles.stage} ${styles[`stage_${d.stage}`] ?? ""}`}>{d.stageLabel}</span>
                      {d.timingLabel && d.open && <span className="muted small" style={{ display: "block", marginTop: 2 }}>{d.timingLabel}</span>}
                    </div>
                  </td>
                  <td data-label="Owner" style={{ whiteSpace: "nowrap" }}>
                    {d.owner}
                  </td>
                  <td data-label="ACV" style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {d.acv === null ? <span className="muted">No amount</span> : money(d.acv)}
                  </td>
                  <td data-label="Created" style={{ whiteSpace: "nowrap" }}>
                    {d.createdAt ? shortDate(d.createdAt) : ""}
                  </td>
                  <td data-label="Last touch">
                    <div className={styles.lastTouch}>
                      <span style={{ whiteSpace: "nowrap" }}>
                        {d.lastTouchAt ? shortDate(d.lastTouchAt) : null} {lastTouchBadge(d)}
                      </span>
                      {d.lastTouchText && (
                        <span className="one-line muted small" title={d.lastTouchText}>
                          {d.lastTouchText}
                        </span>
                      )}
                    </div>
                  </td>
                  <td data-label="Next step" className={d.nextStep ? undefined : "muted"} style={{ whiteSpace: "nowrap" }}>
                    {d.nextStep ?? (d.open ? "None scheduled" : "Closed")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {f.view === "reconnect" && shown.length > 0 && (
        <div className="table-scroll">
          <table className={`${styles.table} phone-cards sortable-head`}>
            <thead>
              <tr>
                {th("name", "Deal")}
                {th("owner", "Owner")}
                {th("lostOn", "Lost")}
                {th("resurface", "Resurfaces")}
                {th("lastTouchAt", "Last touch")}
                <th>
                  <span className="sr-only">Reconnect</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {paged.rows.map((d) => {
                const r = d.reconnect!;
                return (
                  <tr key={d.id}>
                    <td>
                      <div className={styles.dealCell}>
                        <Link href={`/deals?deal=${d.id}`} className={styles.dealLink}>
                          {d.name}
                        </Link>
                        {d.company && d.company !== d.name && <span className="muted small">{d.company}</span>}
                        {d.acv !== null && <span className="muted small">{money(d.acv)} ACV</span>}
                      </div>
                    </td>
                    <td data-label="Owner" style={{ whiteSpace: "nowrap" }}>
                      {d.owner}
                    </td>
                    <td data-label="Lost">
                      <div className={styles.lostCell}>
                        <span>{shortDate(r.lostOn)}</span>
                        {d.lostReason && <span className="muted small">{d.lostReason}</span>}
                      </div>
                    </td>
                    <td data-label="Resurfaces">
                      <div className={styles.lostCell} style={{ minWidth: 180 }}>
                        <span className={r.state === "due" ? "warn" : r.state === "expired" ? "muted" : undefined}>{timing(r)}</span>
                        <span className="muted small">Set to resurface after {plural(r.afterDays, "day")}</span>
                      </div>
                    </td>
                    <td data-label="Last touch">
                      <div className={styles.lastTouch}>
                        <span style={{ whiteSpace: "nowrap" }}>
                          {d.lastTouchAt ? shortDate(d.lastTouchAt) : null} {lastTouchBadge(d)}
                        </span>
                        {d.lastTouchText && (
                          <span className="one-line muted small" title={d.lastTouchText}>
                            {d.lastTouchText}
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ minWidth: 150 }}>{r.state === "due" ? <ReconnectButton dealId={d.id} canEdit={canEdit(d)} /> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {empty}
      <Pagination paged={paged} label={VIEW_LABEL[f.view]} />
    </section>
  );
}

/**
 * Needs attention's rows: grouped by owner unless flattened (`ownerTotal`
 * null), each deal with its warnings and what to do, its last activity and
 * next step. A group split across pages keeps its heading on both. Clicking
 * a deal opens its recent activity and the forecast override.
 */
function AttentionList({
  rows,
  ownerTotal,
  byId,
  open,
  setOpen,
  canEdit,
}: {
  rows: DealRow[];
  ownerTotal: Map<string, number> | null;
  byId: Map<number, ActivityDeal>;
  open: number | null;
  setOpen: (id: number | null) => void;
  canEdit: (d: { ownerId: number | null }) => boolean;
}) {
  const flat = ownerTotal === null;
  const groups: { owner: string; deals: DealRow[] }[] = [];
  for (const d of rows) {
    const g = groups.at(-1);
    if (g && (flat || g.owner === d.owner)) g.deals.push(d);
    else groups.push({ owner: flat ? "" : d.owner, deals: [d] });
  }
  return (
    <>
      {groups.map((g) => (
        <div key={g.owner || "all"} className={styles.group}>
          {!flat && (
            <div className={styles.groupHead}>
              <h2>{g.owner}</h2>
              <span className="muted small">{plural(ownerTotal.get(g.owner) ?? g.deals.length, "deal")}</span>
            </div>
          )}
          {g.deals.map((d) => {
            const isOpen = open === d.id;
            return (
              <div key={d.id}>
                <button type="button" className={styles.row} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : d.id)}>
                  <span aria-hidden="true" className={styles.chevron}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M9 6l6 6-6 6" />
                    </svg>
                  </span>
                  <span className={styles.cell}>
                    <span className={styles.dealName}>{d.name}</span>
                    <span className="muted small">
                      {d.stageLabel}
                      {d.daysInStage !== null ? ` for ${plural(d.daysInStage, "day")}` : ""}
                      {d.acv !== null ? `, ${money(d.acv)} ACV` : ""}
                      {flat ? `, ${d.owner}` : ""}
                    </span>
                    {d.company && d.company !== d.name && <span className="muted small">{d.company}</span>}
                    {d.pushed && <span className="muted small">Marked pushed / inactive</span>}
                  </span>
                  <ul className={styles.fixes} aria-label="What to do">
                    {d.fixes.map((fx) => (
                      <li key={fx.flag}>
                        <span className={`level level-${fx.level}`}>{fx.label}</span>
                        <span className="small" style={{ color: "var(--ink-2)" }}>
                          {fx.fix}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <span className={styles.cell}>
                    <span className="muted small">Last activity</span>
                    {d.lastTouchTime ? (
                      <>
                        <span className="one-line small" title={d.lastTouchText ?? undefined}>
                          {d.lastTouchText}
                        </span>
                        <span className="muted small">{formatPacificDateTime(d.lastTouchTime)}</span>
                      </>
                    ) : (
                      <span className="small">None logged</span>
                    )}
                    <span className="muted small" style={{ marginTop: 4 }}>
                      Next step
                    </span>
                    <span className="small">{d.nextStep ?? "None scheduled"}</span>
                  </span>
                </button>
                {isOpen && <Expanded deal={byId.get(d.id)!} canEdit={canEdit(d)} />}
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}

