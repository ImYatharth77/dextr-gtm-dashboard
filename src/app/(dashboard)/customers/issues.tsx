"use client";

import { useState, useTransition } from "react";
import { PRIORITY_LABELS, type Issue } from "@/lib/customers/issues";
import { shortDate } from "@/lib/format";
import { hubspotDealUrl, hubspotTicketUrl } from "@/lib/hubspot/links";
import { setIssueStatus } from "./actions";
import styles from "./customers.module.css";

// A customer's issues: the tickets on its CS deal in HubSpot. The status
// picker saves to the ticket in HubSpot.

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const PRIORITY_CLASS: Record<string, string> = { URGENT: styles.status_overdue, HIGH: styles.status_declined };

export function CustomerIssues({ dealId, issues }: { dealId: number; issues: Issue[] }) {
  const [showClosed, setShowClosed] = useState(false);
  const open = issues.filter((i) => !i.closed);
  const closed = issues.filter((i) => i.closed);

  return (
    <div className="section" style={{ gap: 8 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
        <h2>Issues{open.length ? ` (${open.length} open)` : ""}</h2>
        <a href={hubspotDealUrl(dealId)} target="_blank" rel="noreferrer" className="small">
          Add an issue in HubSpot
        </a>
      </div>
      {issues.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>
          No issues. Add one on the deal&apos;s Tickets card in HubSpot and it shows here after the next sync.
        </p>
      ) : (
        <>
          {open.length === 0 && <p className="muted small" style={{ margin: 0 }}>No open issues.</p>}
          {open.length > 0 && (
            <ul className={styles.issueList}>
              {open.map((i) => (
                <IssueRow key={i.id} issue={i} />
              ))}
            </ul>
          )}
          {closed.length > 0 && (
            <>
              <button type="button" className="btn-link small" style={{ alignSelf: "flex-start" }} aria-expanded={showClosed} onClick={() => setShowClosed(!showClosed)}>
                {showClosed ? "Hide closed issues" : `Show ${plural(closed.length, "closed issue")}`}
              </button>
              {showClosed && (
                <ul className={styles.issueList}>
                  {closed.map((i) => (
                    <IssueRow key={i.id} issue={i} />
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
      <p className="muted small" style={{ margin: 0 }}>
        Issues are the HubSpot tickets on this CS deal. Changing a status here changes it in HubSpot.
      </p>
    </div>
  );
}

function IssueRow({ issue: i }: { issue: Issue }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  // The status just picked, shown while it saves (HubSpot takes a few seconds).
  const [chosen, setChosen] = useState<string | null>(null);
  const when = i.closed
    ? i.closedOn
      ? `Closed ${shortDate(i.closedOn)}`
      : "Closed"
    : i.openDays === null
      ? null
      : i.openDays === 0
        ? "Opened today"
        : `Open for ${plural(i.openDays, "day")}, since ${shortDate(i.openedOn)}`;

  return (
    <li className={styles.issueRow}>
      <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
        <div style={{ overflowWrap: "anywhere" }}>
          <a href={hubspotTicketUrl(i.id)} target="_blank" rel="noreferrer" style={{ fontWeight: 500 }}>
            {i.subject}
          </a>{" "}
          {i.priority && <span className={`${styles.status} ${PRIORITY_CLASS[i.priority] ?? ""}`}>{PRIORITY_LABELS[i.priority] ?? i.priority}</span>}
        </div>
        <div className="muted small">{[i.owner ?? "No owner", when].filter(Boolean).join(" · ")}</div>
        {i.content && (
          <>
            <button type="button" className="btn-link small" style={{ alignSelf: "flex-start", padding: 0 }} aria-expanded={showDetails} onClick={() => setShowDetails(!showDetails)}>
              {showDetails ? "Hide description" : "Show description"}
            </button>
            {showDetails && <div className="small" style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{i.content}</div>}
          </>
        )}
        {error && (
          <span role="alert" className="error-text small">
            {error}
          </span>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <label className="sr-only" htmlFor={`issue-${i.id}`}>
          Status of {i.subject}
        </label>
        <select
          id={`issue-${i.id}`}
          className="input"
          value={pending && chosen !== null ? chosen : (i.statusId ?? "")}
          disabled={pending || i.statuses.length === 0}
          onChange={(e) => {
            const next = e.target.value;
            setChosen(next);
            setError(null);
            start(async () => {
              const r = await setIssueStatus(i.id, next);
              if (r.error) setError(r.error);
            });
          }}
        >
          {!i.statuses.some((s) => s.id === i.statusId) && <option value={i.statusId ?? ""}>{i.statusLabel}</option>}
          {i.statuses.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        {pending && <span className="muted small">Saving…</span>}
      </div>
    </li>
  );
}
