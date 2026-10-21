"use client";

import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { FilterBar, MultiPick } from "@/components/filter-bar";
import { InfoTip } from "@/components/info-tip";
import { Pagination, usePages } from "@/components/pagination";
import { attentionQueue } from "@/lib/activity/attention";
import type { ActivityDeal } from "@/lib/activity/load";
import { FLAG_LABELS, type Flag } from "@/lib/activity/rigor";
import { activityLine } from "@/lib/activity/text";
import { ALL_STAGES } from "@/lib/forecast/engine";
import { money } from "@/lib/format";
import type { RigorSettings } from "@/lib/settings";
import { formatPacificDateTime } from "@/lib/time/pacific";
import styles from "./activity.module.css";
import { Expanded } from "./deal-activity";
import { DueReconnects, lostDeals, ReconnectList } from "./reconnect-list";

/**
 * Activity: only the open deals that need something done, grouped by owner,
 * the most urgent first, each warning with what to do about it. Accounts is
 * the full deal list.
 */
export function AttentionList({ deals, rigor, myOwnerId, isAdmin }: { deals: ActivityDeal[]; rigor: RigorSettings; myOwnerId: number | null; isAdmin: boolean }) {
  const [q, setQ] = useState("");
  const [owners, setOwners] = useState<string[]>([]);
  const [flags, setFlags] = useState<string[]>([]);
  const [stages, setStages] = useState<string[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  // Needs attention, or the Reconnect list of lost deals. Kept in the address (?view=reconnect) so it can be linked to.
  const params = useSearchParams();
  const [view, setView] = useState<"attention" | "reconnect">(params.get("view") === "reconnect" ? "reconnect" : "attention");
  const lost = useMemo(() => lostDeals(deals), [deals]);
  const dueCount = lost.filter((d) => d.reconnect.state === "due").length;
  const choose = (v: "attention" | "reconnect") => {
    setView(v);
    const url = new URL(window.location.href);
    if (v === "reconnect") url.searchParams.set("view", "reconnect");
    else url.searchParams.delete("view");
    window.history.replaceState(null, "", url.pathname + url.search);
  };

  const all = useMemo(() => attentionQueue(deals.map((d) => ({ ...d, pushed: d.pushed !== null })), rigor), [deals, rigor]);
  const byId = useMemo(() => new Map(deals.map((d) => [d.id, d])), [deals]);

  // Each filter's counts respect the other filters.
  type Item = (typeof all)[number]["deals"][number];
  const pass = (i: Item, skip?: "owner" | "flag" | "stage") => {
    const query = q.trim().toLowerCase();
    if (query && !i.deal.name.toLowerCase().includes(query)) return false;
    if (skip !== "owner" && owners.length && !owners.includes(i.deal.owner)) return false;
    if (skip !== "flag" && flags.length && !i.fixes.some((f) => flags.includes(f.flag))) return false;
    if (skip !== "stage" && stages.length && !stages.includes(i.deal.stage)) return false;
    return true;
  };
  const items = all.flatMap((g) => g.deals);
  const filtered = all.map((g) => ({ ...g, deals: g.deals.filter((i) => pass(i)) })).filter((g) => g.deals.length);
  const shown = filtered.reduce((n, g) => n + g.deals.length, 0);
  // Pages of 15 deals across the groups; a group split across pages shows its heading on both.
  const paged = usePages(filtered.flatMap((g) => g.deals), JSON.stringify([q, owners, flags, stages]));
  const ownerTotal = new Map(filtered.map((g) => [g.owner, g.deals.length]));
  const groups: { owner: string; deals: Item[] }[] = [];
  for (const i of paged.rows) {
    const g = groups.at(-1);
    if (g?.owner === i.deal.owner) g.deals.push(i);
    else groups.push({ owner: i.deal.owner, deals: [i] });
  }
  const count = (skip: "owner" | "flag" | "stage", test: (i: Item) => boolean) => items.filter((i) => pass(i, skip) && test(i)).length;
  const ownerOptions = all.map((g) => g.owner).sort().map((o) => ({ value: o, label: o, count: count("owner", (i) => i.deal.owner === o) }));
  const flagOptions = (Object.keys(FLAG_LABELS) as Flag[]).filter((f) => items.some((i) => i.fixes.some((x) => x.flag === f))).map((f) => ({ value: f, label: FLAG_LABELS[f], count: count("flag", (i) => i.fixes.some((x) => x.flag === f)) }));
  const stageOptions = ALL_STAGES.filter((s) => items.some((i) => i.deal.stage === s)).map((s) => ({ value: s, label: items.find((i) => i.deal.stage === s)!.deal.stageLabel, count: count("stage", (i) => i.deal.stage === s) }));
  const filterCount = (owners.length ? 1 : 0) + (flags.length ? 1 : 0) + (stages.length ? 1 : 0);
  const openDeals = deals.filter((d) => d.open).length;
  const [w, x, y] = rigor.touchWarningDays;

  const switcher = (
    <div role="tablist" aria-label="Activity" className="chip-row">
      <button type="button" role="tab" className="chip" aria-selected={view === "attention"} aria-pressed={view === "attention"} onClick={() => choose("attention")}>
        Needs attention
      </button>
      <button type="button" role="tab" className="chip" aria-selected={view === "reconnect"} aria-pressed={view === "reconnect"} onClick={() => choose("reconnect")}>
        Reconnect{dueCount ? ` (${dueCount} due)` : ""}
      </button>
    </div>
  );

  if (view === "reconnect") {
    return (
      <section className="section" style={{ gap: 16 }}>
        <div className="card-head">
          <h1>Reconnect</h1>
          {switcher}
        </div>
        <ReconnectList deals={lost} myOwnerId={myOwnerId} isAdmin={isAdmin} />
      </section>
    );
  }

  return (
    <section className="section" style={{ gap: 16 }}>
      <div className="card-head">
        <h1>Needs attention</h1>
        {switcher}
        <InfoTip>
          <span>Every open deal with a warning, grouped by owner. The most urgent deal comes first: a missed demo follow-up, then past due, then the longest without a touch.</span>
          <span>
            A touch is a call, email or meeting logged on the deal, its contacts or its company. Untouched for over {w} days is amber, over {x} orange, over {y} (or never) red. Stuck is over {rigor.stuckDays} days in one stage; past due is over {rigor.pastDueDaysAfterDemoHeld} days since Demo Held.
          </span>
          <span>A deal marked pushed / inactive isn&apos;t flagged as stuck or past due. Days count on Pacific time. These limits are set on Settings.</span>
        </InfoTip>
      </div>
      <div className="muted" aria-live="polite">
        {items.length === 0
          ? `All ${openDeals} open deals look fine.`
          : shown === items.length
            ? `${items.length} of ${openDeals} open deals need attention. Click a deal for its recent activity.`
            : `${shown} of the ${items.length} deals needing attention shown.`}
      </div>

      <FilterBar
        search={q}
        onSearch={setQ}
        searchLabel="Search deals"
        count={filterCount}
        onClear={
          filterCount || q
            ? () => {
                setQ("");
                setOwners([]);
                setFlags([]);
                setStages([]);
              }
            : null
        }
      >
        <MultiPick label="Owner" options={ownerOptions} chosen={owners} onChange={setOwners} />
        <MultiPick label="Warning" options={flagOptions} chosen={flags} onChange={setFlags} />
        <MultiPick label="Stage" options={stageOptions} chosen={stages} onChange={setStages} />
      </FilterBar>

      <DueReconnects deals={lost} myOwnerId={myOwnerId} isAdmin={isAdmin} />

      {groups.map((g) => (
        <div key={g.owner} className={styles.group}>
          <div className={styles.groupHead}>
            <h2>{g.owner}</h2>
            <span className="muted small">
              {ownerTotal.get(g.owner)} deal{ownerTotal.get(g.owner) === 1 ? "" : "s"}
            </span>
          </div>
          {g.deals.map(({ deal: d, fixes }) => {
            const full = byId.get(d.id)!;
            const isOpen = open === d.id;
            const canEdit = isAdmin || (myOwnerId !== null && d.ownerId === myOwnerId);
            const last = d.lastTouch;
            const lastText = last ? `${activityLine(last)}${last.ownerName ? `, ${last.ownerName}` : ""}` : null;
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
                      {d.acv !== null ? `, ${money(d.acv)} ACV` : ""}
                    </span>
                    {d.pushed && <span className="muted small">Marked pushed / inactive</span>}
                  </span>
                  <ul className={styles.fixes} aria-label="What to do">
                    {fixes.map((f) => (
                      <li key={f.flag}>
                        <span className={`level level-${f.level}`}>{f.label}</span>
                        <span className="small" style={{ color: "var(--ink-2)" }}>
                          {f.fix}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <span className={styles.cell}>
                    <span className="muted small">Last activity</span>
                    {last ? (
                      <>
                        <span className="one-line small" title={lastText ?? undefined}>
                          {lastText}
                        </span>
                        <span className="muted small">{formatPacificDateTime(last.at)}</span>
                      </>
                    ) : (
                      <span className="small">None logged</span>
                    )}
                    <span className="muted small" style={{ marginTop: 4 }}>
                      Next step
                    </span>
                    <span className="small">{d.nextStepLabel ?? "None scheduled"}</span>
                  </span>
                </button>
                {isOpen && <Expanded deal={full} canEdit={canEdit} />}
              </div>
            );
          })}
        </div>
      ))}
      {items.length > 0 && shown === 0 && <p className="muted">No deals match these filters.</p>}
      <Pagination paged={paged} label="Deals needing attention" />
    </section>
  );
}
