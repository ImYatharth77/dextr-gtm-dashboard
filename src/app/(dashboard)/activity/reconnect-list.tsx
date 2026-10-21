"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { FilterBar, MultiPick } from "@/components/filter-bar";
import type { ActivityDeal } from "@/lib/activity/load";
import { RECONNECT_WINDOW_DAYS, type Reconnect } from "@/lib/activity/reconnect";
import { money, shortDate } from "@/lib/format";
import { formatPacificDateTime } from "@/lib/time/pacific";
import { markReconnected } from "./actions";
import styles from "./activity.module.css";

type LostDeal = ActivityDeal & { reconnect: Reconnect };

const ORDER: Record<Reconnect["state"], number> = { due: 0, upcoming: 1, reconnected: 2, expired: 3 };
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Closed Lost deals with "Resurface after" set, from HubSpot. */
export function lostDeals(deals: ActivityDeal[]): LostDeal[] {
  return deals.filter((d): d is LostDeal => d.reconnect !== null);
}

/** Where a lost deal is in its reconnect timeline, in a few words. */
function timing(r: Reconnect): string {
  switch (r.state) {
    case "upcoming":
      return `Resurfaces ${shortDate(r.resurfaceOn)}, in ${plural(r.days, "day")}`;
    case "due":
      return `Due since ${shortDate(r.resurfaceOn)}, ${plural(r.days, "day")} left`;
    case "reconnected":
      return `Reconnected${r.reconnected?.by ? ` by ${r.reconnected.by}` : ""}, ${formatPacificDateTime(r.reconnected!.at)}`;
    case "expired":
      return `Not reconnected; dropped off after ${shortDate(r.dueUntil)}`;
  }
}

function ReconnectButton({ deal, canEdit }: { deal: LostDeal; canEdit: boolean }) {
  const [saving, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (!canEdit) return <span className="muted small">The owner or an admin can mark it</span>;
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
      <button
        type="button"
        className="btn btn-primary"
        style={{ minHeight: 36, padding: "4px 16px", fontSize: 14 }}
        disabled={saving}
        onClick={() => {
          setError(null);
          start(async () => {
            const r = await markReconnected(deal.id);
            if (r.error) setError(r.error);
          });
        }}
      >
        {saving ? "Saving…" : "Reconnect"}
      </button>
      {error && (
        <span role="alert" className="error-text small">
          {error}
        </span>
      )}
    </span>
  );
}

/**
 * Lost deals due to reconnect, for the top of Needs attention: each stays
 * for RECONNECT_WINDOW_DAYS after its resurface date, until someone clicks
 * Reconnect.
 */
export function DueReconnects({ deals, myOwnerId, isAdmin }: { deals: LostDeal[]; myOwnerId: number | null; isAdmin: boolean }) {
  const due = deals.filter((d) => d.reconnect.state === "due").sort((a, b) => a.reconnect.days - b.reconnect.days || (b.acv ?? 0) - (a.acv ?? 0));
  if (!due.length) return null;
  return (
    <div className={styles.group}>
      <div className={styles.groupHead}>
        <h2>Lost deals to reconnect</h2>
        <span className="muted small">{plural(due.length, "deal")}</span>
      </div>
      {due.map((d) => (
        <div key={d.id} className={styles.reconnectRow}>
          <span className={styles.cell}>
            <Link href={`/accounts?deal=${d.id}`} className={styles.dealName}>
              {d.name}
            </Link>
            <span className="muted small">
              {d.owner}
              {d.acv !== null ? `, ${money(d.acv)} ACV` : ""}
            </span>
          </span>
          <span className={styles.cell}>
            <span className="small">
              Lost {shortDate(d.reconnect.lostOn)}
              {d.lostReason ? `: ${d.lostReason}` : ""}
            </span>
            <span className={`small ${d.reconnect.days <= 2 ? "warn" : "muted"}`}>{timing(d.reconnect)}</span>
          </span>
          <ReconnectButton deal={d} canEdit={isAdmin || (myOwnerId !== null && d.ownerId === myOwnerId)} />
        </div>
      ))}
    </div>
  );
}

/** Every lost deal with a resurface period: due, coming up, reconnected, or dropped off. */
export function ReconnectList({ deals, myOwnerId, isAdmin }: { deals: LostDeal[]; myOwnerId: number | null; isAdmin: boolean }) {
  const [q, setQ] = useState("");
  const [owners, setOwners] = useState<string[]>([]);
  const [states, setStates] = useState<string[]>([]);

  const sorted = useMemo(
    () =>
      [...deals].sort((a, b) => {
        const s = ORDER[a.reconnect.state] - ORDER[b.reconnect.state];
        if (s) return s;
        // Due: least time left first. Coming up: soonest first. Done or dropped: most recent first.
        if (a.reconnect.state === "due" || a.reconnect.state === "upcoming") return a.reconnect.days - b.reconnect.days;
        return b.reconnect.resurfaceOn.localeCompare(a.reconnect.resurfaceOn);
      }),
    [deals],
  );
  const pass = (d: LostDeal, skip?: "owner" | "state") =>
    (!q.trim() || d.name.toLowerCase().includes(q.trim().toLowerCase())) &&
    (skip === "owner" || !owners.length || owners.includes(d.owner)) &&
    (skip === "state" || !states.length || states.includes(d.reconnect.state));
  const shown = sorted.filter((d) => pass(d));
  const ownerOptions = [...new Set(deals.map((d) => d.owner))].sort().map((o) => ({ value: o, label: o, count: deals.filter((d) => pass(d, "owner") && d.owner === o).length }));
  const stateOptions = (
    [
      ["due", "Due now"],
      ["upcoming", "Coming up"],
      ["reconnected", "Reconnected"],
      ["expired", "Dropped off"],
    ] as const
  ).map(([value, label]) => ({ value, label, count: deals.filter((d) => pass(d, "state") && d.reconnect.state === value).length }));
  const filters = (owners.length ? 1 : 0) + (states.length ? 1 : 0);

  return (
    <>
      <div className="muted" aria-live="polite">
        {deals.length === 0
          ? "No lost deals have a resurface date yet. Set “Resurface after (days)” on a Closed Lost deal in HubSpot and it appears here."
          : `${plural(deals.length, "lost deal")} set to resurface: ${deals.filter((d) => d.reconnect.state === "due").length} due now, ${deals.filter((d) => d.reconnect.state === "upcoming").length} coming up.`}
      </div>
      {deals.length > 0 && (
        <>
          <FilterBar
            search={q}
            onSearch={setQ}
            searchLabel="Search lost deals"
            count={filters}
            onClear={
              filters || q
                ? () => {
                    setQ("");
                    setOwners([]);
                    setStates([]);
                  }
                : null
            }
          >
            <MultiPick label="Owner" options={ownerOptions} chosen={owners} onChange={setOwners} />
            <MultiPick label="Status" options={stateOptions} chosen={states} onChange={setStates} />
          </FilterBar>
          <div className="table-scroll">
            <table className="phone-cards">
              <thead>
                <tr>
                  <th>Deal</th>
                  <th>Owner</th>
                  <th>Lost</th>
                  <th>Resurface after</th>
                  <th>When</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <Link href={`/accounts?deal=${d.id}`} className={styles.dealName}>
                        {d.name}
                      </Link>
                      {d.acv !== null && <span className="muted small"> {money(d.acv)} ACV</span>}
                    </td>
                    <td data-label="Owner">{d.owner}</td>
                    <td data-label="Lost">
                      <span>
                        {shortDate(d.reconnect.lostOn)}
                        {d.lostReason && <span className="muted small"> {d.lostReason}</span>}
                      </span>
                    </td>
                    <td data-label="Resurface after">{plural(d.reconnect.afterDays, "day")}</td>
                    <td data-label="When" className={d.reconnect.state === "due" ? "warn" : d.reconnect.state === "expired" ? "muted" : undefined}>
                      {timing(d.reconnect)}
                    </td>
                    <td>{d.reconnect.state === "due" ? <ReconnectButton deal={d} canEdit={isAdmin || (myOwnerId !== null && d.ownerId === myOwnerId)} /> : null}</td>
                  </tr>
                ))}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted">
                      No lost deals match these filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="muted small">
        A Closed Lost deal resurfaces the set number of days after it was lost (Pacific days) and shows at the top of Needs attention for {RECONNECT_WINDOW_DAYS} days. Clicking
        Reconnect marks it handled; if nobody does, it drops off for good. The deal&apos;s owner or an admin can mark it.
      </p>
    </>
  );
}
