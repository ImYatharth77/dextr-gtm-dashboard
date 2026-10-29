"use client";

// Reconnecting with lost deals: the Reconnect button, a lost deal's timeline
// in a few words, and the "Lost deals to reconnect" block at the top of
// Needs attention.

import Link from "next/link";
import { useState, useTransition } from "react";
import type { Reconnect } from "@/lib/activity/reconnect";
import type { DealRow } from "@/lib/deal-filters";
import { money, shortDate } from "@/lib/format";
import { formatPacificDateTime } from "@/lib/time/pacific";
import { markReconnected } from "./actions";
import styles from "./deals.module.css";

export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Where a lost deal is in its reconnect timeline, in a few words. */
export function timing(r: Reconnect): string {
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

export function ReconnectButton({ dealId, canEdit }: { dealId: number; canEdit: boolean }) {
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
            const r = await markReconnected(dealId);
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
 * for a week after its resurface date, until someone clicks Reconnect.
 */
export function DueReconnects({ deals, canEdit }: { deals: DealRow[]; canEdit: (d: DealRow) => boolean }) {
  const due = deals.filter((d) => d.reconnect?.state === "due").sort((a, b) => a.reconnect!.days - b.reconnect!.days || (b.acv ?? 0) - (a.acv ?? 0));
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
            <Link href={`/deals?deal=${d.id}`} className={styles.dealLink}>
              {d.name}
            </Link>
            <span className="muted small">
              {d.owner}
              {d.acv !== null ? `, ${money(d.acv)} ACV` : ""}
            </span>
          </span>
          <span className={styles.cell}>
            <span className="small">
              Lost {shortDate(d.reconnect!.lostOn)}
              {d.lostReason ? `: ${d.lostReason}` : ""}
            </span>
            <span className={`small ${d.reconnect!.days <= 2 ? "warn" : "muted"}`}>{timing(d.reconnect!)}</span>
          </span>
          <ReconnectButton dealId={d.id} canEdit={canEdit(d)} />
        </div>
      ))}
    </div>
  );
}
