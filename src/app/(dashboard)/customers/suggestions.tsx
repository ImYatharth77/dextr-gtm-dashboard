"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { Suggestion } from "@/lib/customers/suggestions";
import { PRIORITY_LABELS } from "@/lib/customers/tickets";
import { formatPacificDateTime } from "@/lib/time/pacific";
import { dismissSuggestion, settleStuckSuggestion } from "./actions";
import styles from "./customers.module.css";
import { TicketForm, type OwnerOption } from "./ticket-form";

// A ticket Claude suggested from a customer's email. Nothing is in HubSpot
// until someone reviews the draft and creates it; Dismiss drops it for good.
// A ticket whose creation got no answer from HubSpot shows here too, for
// someone to check HubSpot and settle.

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function SuggestionCard({
  suggestion: s,
  customer,
  owners,
  defaultOwnerId,
  onCreated,
  onNotice,
}: {
  suggestion: Suggestion;
  /** Shown on the list of every customer's suggestions; left out on the customer's own page. */
  customer?: { id: number; name: string };
  owners: OwnerOption[];
  defaultOwnerId: number | null;
  onCreated: (ticket: { id: number; subject: string; warning?: string }) => void;
  /** A message to keep above the list: this card may be gone once it's shown. */
  onNotice: (text: string) => void;
}) {
  const [reviewing, setReviewing] = useState(false);
  const [showEmail, setShowEmail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const act = (fn: () => Promise<{ error?: string; gone?: boolean; message?: string }>) => {
    setError(null);
    start(async () => {
      const r = await fn();
      if (r.gone && r.error) onNotice(r.error);
      else if (r.error) setError(r.error);
      else if (r.message) onNotice(r.message);
    });
  };

  if (s.stuck) {
    return (
      <li className={styles.suggestion}>
        <div className="small muted">
          {customer && (
            <>
              <Link href={`/customers?customer=${customer.id}`} style={{ fontWeight: 500 }}>
                {customer.name}
              </Link>
              {" · "}
            </>
          )}
          From an email from {s.emailFrom ?? "the customer"}
          {s.emailAt ? `, ${formatPacificDateTime(s.emailAt)}` : ""}
        </div>
        <div style={{ fontWeight: 500, overflowWrap: "anywhere" }}>{s.subject || s.emailSubject || "(no subject)"}</div>
        <div className="small warn">HubSpot didn&apos;t answer while this ticket was being created, so it may or may not be there. The dashboard checks HubSpot every 15 minutes, or check now.</div>
        <div className={styles.suggestionActions}>
          <button type="button" className="btn-link small" disabled={pending} onClick={() => act(() => settleStuckSuggestion(s.id, "check"))}>
            {pending ? "Checking HubSpot…" : "Check HubSpot"}
          </button>
          <button type="button" className="btn-link small" disabled={pending} onClick={() => act(() => settleStuckSuggestion(s.id, "in_hubspot"))}>
            It&apos;s in HubSpot
          </button>
        </div>
        {error && (
          <span role="alert" className="error-text small">
            {error}
          </span>
        )}
      </li>
    );
  }

  return (
    <li className={styles.suggestion}>
      <div className="small muted">
        {customer && (
          <>
            <Link href={`/customers?customer=${customer.id}`} style={{ fontWeight: 500 }}>
              {customer.name}
            </Link>
            {" · "}
          </>
        )}
        Suggested from an email from {s.emailFrom ?? "the customer"}
        {s.emailAt ? `, ${formatPacificDateTime(s.emailAt)}` : ""}
        {s.followUps > 0 && ` · ${plural(s.followUps, "more email")} in this thread since`}
      </div>
      <div style={{ overflowWrap: "anywhere" }}>
        <span style={{ fontWeight: 500 }}>{s.subject}</span> {s.priority && <span className={styles.status}>{PRIORITY_LABELS[s.priority]}</span>}
      </div>
      {s.reason && <div className="small">{s.reason}</div>}
      {showEmail && (
        <div className="small" style={{ whiteSpace: "pre-line", overflowWrap: "anywhere", padding: "8px 10px", border: "1px solid var(--line-soft)", borderRadius: "var(--radius)", background: "var(--surface)" }}>
          <div className="muted">{s.emailSubject ?? "(no subject)"}</div>
          {s.emailText || "(This email has no text.)"}
        </div>
      )}
      {reviewing ? (
        <TicketForm
          dealId={s.dealId}
          owners={owners}
          draft={{ subject: s.subject, description: s.description, priority: s.priority, ownerId: defaultOwnerId, emailId: s.emailId, suggestionId: s.id }}
          onCancel={() => setReviewing(false)}
          onCreated={onCreated}
          onGone={onNotice}
        />
      ) : (
        <div className={styles.suggestionActions}>
          <button type="button" className="btn-link small" disabled={pending} onClick={() => setReviewing(true)}>
            Review and create
          </button>
          <button type="button" className="btn-link small" aria-expanded={showEmail} onClick={() => setShowEmail(!showEmail)}>
            {showEmail ? "Hide the email" : "Show the email"}
          </button>
          <button type="button" className="btn-link small" disabled={pending} onClick={() => act(() => dismissSuggestion(s.id))}>
            {pending ? "Dismissing…" : "Dismiss suggestion"}
          </button>
        </div>
      )}
      {error && (
        <span role="alert" className="error-text small">
          {error}
        </span>
      )}
    </li>
  );
}
