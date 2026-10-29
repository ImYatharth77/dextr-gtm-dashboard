"use client";

// A deal's recent activity and its forecast override, opened from a row in
// the Needs attention view.

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { LinkedText } from "@/components/linked-text";
import type { ActivityDeal } from "@/lib/activity/load";
import { activityLine, tidyTitle, TYPE_LABEL } from "@/lib/activity/text";
import { CALL_OUTCOMES, callLength } from "@/lib/hubspot/dispositions";
import { formatPacificDateTime } from "@/lib/time/pacific";
import styles from "./deals.module.css";
import { setPushed } from "./actions";

type Activity = {
  key: string;
  type: string;
  at: string | null;
  who: string | null;
  title: string | null;
  body: string | null;
  direction: string | null;
  status: string | null;
  durationMs: number | null;
  details: Record<string, string | undefined>;
};

function Detail({ a }: { a: Activity }) {
  const meta: [string, string][] = [];
  if (a.who) meta.push(["By", a.who]);
  if (a.at) meta.push(["When", `${formatPacificDateTime(a.at)} PT`]);
  if (a.type === "call") {
    if (a.direction) meta.push(["Direction", a.direction.toLowerCase()]);
    const outcome = a.details.disposition ? CALL_OUTCOMES[a.details.disposition] : undefined;
    if (outcome) meta.push(["Outcome", outcome]);
    const len = callLength(a.durationMs);
    if (len) meta.push(["Length", len]);
    const number = a.details.to_number ?? a.details.from_number;
    if (number) meta.push(["Number", String(number)]);
    if (a.details.source === "aircall") meta.push(["Source", "Aircall only, not logged in HubSpot"]);
    if (a.details.recording_url) meta.push(["Recording", "Available in Aircall"]);
  }
  if (a.type === "email") {
    if (a.details.from) meta.push(["From", String(a.details.from)]);
    if (a.details.to) meta.push(["To", String(a.details.to)]);
  }
  if (a.type === "meeting" && a.status) meta.push(["Outcome", a.status.toLowerCase().replace(/_/g, " ")]);
  if (a.type === "task" && a.status) meta.push(["Status", a.status.toLowerCase().replace(/_/g, " ")]);
  return (
    <div style={{ flex: "2 1 420px", minWidth: 0, background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 14, boxShadow: "var(--shadow-card)", padding: "18px 20px", display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ fontSize: 17, fontWeight: 600 }}>{tidyTitle(a.title) || activityLine({ ...a, disposition: a.details.disposition })}</div>
      <div style={{ display: "grid", gridTemplateColumns: "110px minmax(0, 1fr)", gap: "4px 12px" }}>
        {meta.map(([k, v]) => (
          <div key={k} style={{ display: "contents" }}>
            <div className="muted">{k}</div>
            <div style={{ overflowWrap: "anywhere" }}>{v}</div>
          </div>
        ))}
      </div>
      {a.body && <div style={{ borderTop: "1px solid var(--line-soft)", paddingTop: 12, whiteSpace: "pre-line", overflowWrap: "anywhere" }}><LinkedText text={a.body} /></div>}
    </div>
  );
}

export function Expanded({ deal, canEdit }: { deal: ActivityDeal; canEdit: boolean }) {
  const [activities, setActivities] = useState<Activity[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  const [saving, startSaving] = useTransition();
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/deals/${deal.id}/activities`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? `Error ${r.status}`);
        if (!cancelled) setActivities(j.activities);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [deal.id]);

  const note = deal.pushed
    ? `Marked by ${deal.pushed.by ?? "someone"}, ${formatPacificDateTime(deal.pushed.at)} PT. Not counted in this month's forecast.`
    : "Timing status comes from the stage and days in stage. The deal owner can mark it pushed if the prospect asks to wait.";

  return (
    <div className={styles.expanded}>
      <div style={{ flex: "1 1 340px", minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
        {deal.open && (
          <div className="field" style={{ paddingBottom: 14, marginBottom: 6, borderBottom: "1px solid var(--line)" }}>
            <label htmlFor={`ov-${deal.id}`} style={{ fontWeight: 600, color: "var(--ink)", fontSize: 15 }}>
              This month&apos;s forecast
            </label>
            <select
              id={`ov-${deal.id}`}
              className="input"
              style={{ maxWidth: 320 }}
              value={deal.pushed ? "pushed" : "rules"}
              disabled={!canEdit || saving}
              onChange={(e) => {
                const pushed = e.target.value === "pushed";
                setSaveError(null);
                startSaving(async () => {
                  const r = await setPushed(deal.id, pushed);
                  if (r.error) setSaveError(r.error);
                });
              }}
            >
              <option value="rules">Follow the timing rules</option>
              <option value="pushed">Pushed / inactive</option>
            </select>
            <span className="muted small">{saving ? "Saving…" : note}</span>
            {!canEdit && <span className="muted small">Only {deal.owner} or an admin can change this.</span>}
            {saveError && (
              <span role="alert" className="error-text small">
                {saveError}
              </span>
            )}
          </div>
        )}
        <div style={{ fontWeight: 600 }}>Recent activity</div>
        {error && <p className="error-text">Couldn&apos;t load activity: {error}</p>}
        {!activities && !error && <p className="muted">Loading…</p>}
        {activities?.length === 0 && <p className="muted">Nothing logged in HubSpot for this deal, its contacts or its company.</p>}
        {activities?.slice(0, 10).map((a, i) => (
          <button
            key={a.key}
            type="button"
            aria-pressed={i === selected}
            onClick={() => setSelected(i)}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 2,
              width: "100%",
              minHeight: 44,
              padding: "10px 12px",
              textAlign: "left",
              font: "inherit",
              color: "var(--ink)",
              cursor: "pointer",
              borderRadius: "var(--radius)",
              border: `1px solid ${i === selected ? "var(--accent)" : "var(--line)"}`,
              background: "var(--surface)",
              boxShadow: i === selected ? "0 0 0 1px var(--accent)" : "none",
              transition: "border-color 150ms, box-shadow 150ms",
            }}
          >
            <span className="muted small">{a.at ? formatPacificDateTime(a.at) : "No date"}</span>
            <span>
              <strong>{TYPE_LABEL[a.type] ?? a.type}</strong>
              <span style={{ color: "var(--ink-2)" }}>
                {a.who ? `, ${a.who}` : ""}
                {a.type === "call" ? `, ${activityLine({ ...a, disposition: a.details.disposition }).split(", ").slice(1).join(", ")}` : a.title ? `: ${tidyTitle(a.title)}` : ""}
              </span>
            </span>
          </button>
        ))}
        <Link href={`/deals?deal=${deal.id}`} style={{ marginTop: 6, padding: "10px 0" }}>
          Open the deal&apos;s full history
        </Link>
      </div>
      {activities && activities[selected] && <Detail a={activities[selected]} />}
    </div>
  );
}
