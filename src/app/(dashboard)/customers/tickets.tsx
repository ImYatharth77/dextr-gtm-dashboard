"use client";

import { useState, useTransition } from "react";
import type { Suggestion } from "@/lib/customers/suggestions";
import { PRIORITY_LABELS, type CustomerTicket } from "@/lib/customers/tickets";
import { shortDate } from "@/lib/format";
import { hubspotTicketUrl } from "@/lib/hubspot/links";
import { setTicketStatus } from "./actions";
import styles from "./customers.module.css";
import { SuggestionCard } from "./suggestions";
import { CreatedNote, EMPTY_DRAFT, Notice, TicketForm, type OwnerOption } from "./ticket-form";

// A customer's tickets: the HubSpot tickets on its CS deal, the ones Claude
// suggested from its emails, and a form for a new one. The status picker on
// each ticket saves to HubSpot.

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const PRIORITY_CLASS: Record<string, string> = { URGENT: styles.status_overdue, HIGH: styles.status_declined };

export type Created = { id: number; subject: string; warning?: string };

export function CustomerTickets({
  dealId,
  tickets,
  suggestions,
  owners,
  defaultOwnerId,
}: {
  dealId: number;
  tickets: CustomerTicket[];
  suggestions: Suggestion[];
  owners: OwnerOption[];
  defaultOwnerId: number | null;
}) {
  const [showClosed, setShowClosed] = useState(false);
  const [adding, setAdding] = useState(false);
  // Kept here, not in the form or the suggestion: those disappear once the ticket is in.
  const [created, setCreated] = useState<Created | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const open = tickets.filter((t) => !t.closed);
  const closed = tickets.filter((t) => t.closed);

  return (
    <div className="section" style={{ gap: 10 }} id="tickets">
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
        <h2>Tickets{open.length ? ` (${open.length} open)` : ""}</h2>
        {!adding && (
          <button type="button" className="btn btn-outline" onClick={() => setAdding(true)}>
            New ticket
          </button>
        )}
      </div>
      {created && <CreatedNote ticket={created} onClose={() => setCreated(null)} />}
      {notice && <Notice text={notice} onClose={() => setNotice(null)} />}
      {adding && (
        <TicketForm
          dealId={dealId}
          owners={owners}
          draft={{ ...EMPTY_DRAFT, ownerId: defaultOwnerId }}
          onCancel={() => setAdding(false)}
          onCreated={(t) => {
            setAdding(false);
            setCreated(t);
          }}
        />
      )}

      {suggestions.length > 0 && (
        <>
          <h3 style={{ margin: "4px 0 0" }}>Suggested from emails ({suggestions.length})</h3>
          <ul className={styles.suggestionList}>
            {suggestions.map((s) => (
              <SuggestionCard key={s.id} suggestion={s} owners={owners} defaultOwnerId={defaultOwnerId} onCreated={setCreated} onNotice={setNotice} />
            ))}
          </ul>
        </>
      )}

      {tickets.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>
          No tickets yet.
        </p>
      ) : (
        <>
          {open.length === 0 && <p className="muted small" style={{ margin: 0 }}>No open tickets.</p>}
          {open.length > 0 && (
            <ul className={styles.ticketList}>
              {open.map((t) => (
                <TicketItem key={t.id} ticket={t} />
              ))}
            </ul>
          )}
          {closed.length > 0 && (
            <>
              <button type="button" className="btn-link small" style={{ alignSelf: "flex-start" }} aria-expanded={showClosed} onClick={() => setShowClosed(!showClosed)}>
                {showClosed ? "Hide closed tickets" : `Show ${plural(closed.length, "closed ticket")}`}
              </button>
              {showClosed && (
                <ul className={styles.ticketList}>
                  {closed.map((t) => (
                    <TicketItem key={t.id} ticket={t} />
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
      <p className="muted small" style={{ margin: 0 }}>
        The HubSpot tickets on this CS deal, also added on the deal&apos;s Tickets card in HubSpot. Changing a status here changes it in HubSpot. Suggestions come from this customer&apos;s emails; nothing is created until you create it.
      </p>
    </div>
  );
}

function TicketItem({ ticket: t }: { ticket: CustomerTicket }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  // The status just picked, shown while it saves (HubSpot takes a few seconds).
  const [chosen, setChosen] = useState<string | null>(null);
  const when = t.closed
    ? t.closedOn
      ? `Closed ${shortDate(t.closedOn)}`
      : "Closed"
    : t.openDays === null
      ? null
      : t.openDays === 0
        ? "Opened today"
        : `Open for ${plural(t.openDays, "day")}, since ${shortDate(t.openedOn)}`;

  return (
    <li className={styles.ticketRow}>
      <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
        <div style={{ overflowWrap: "anywhere" }}>
          <a href={hubspotTicketUrl(t.id)} target="_blank" rel="noreferrer" style={{ fontWeight: 500 }}>
            {t.subject}
          </a>{" "}
          {t.priority && <span className={`${styles.status} ${PRIORITY_CLASS[t.priority] ?? ""}`}>{PRIORITY_LABELS[t.priority] ?? t.priority}</span>}
        </div>
        <div className="muted small">{[t.owner ?? "No owner", when].filter(Boolean).join(" · ")}</div>
        {t.content && (
          <>
            <button type="button" className="btn-link small" style={{ alignSelf: "flex-start", padding: 0 }} aria-expanded={showDetails} onClick={() => setShowDetails(!showDetails)}>
              {showDetails ? "Hide description" : "Show description"}
            </button>
            {showDetails && <div className="small" style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{t.content}</div>}
          </>
        )}
        {error && (
          <span role="alert" className="error-text small">
            {error}
          </span>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <label className="sr-only" htmlFor={`ticket-${t.id}`}>
          Status of {t.subject}
        </label>
        <select
          id={`ticket-${t.id}`}
          className="input"
          value={pending && chosen !== null ? chosen : (t.statusId ?? "")}
          disabled={pending || t.statuses.length === 0}
          onChange={(e) => {
            const next = e.target.value;
            setChosen(next);
            setError(null);
            start(async () => {
              const r = await setTicketStatus(t.id, next);
              if (r.error) setError(r.error);
            });
          }}
        >
          {!t.statuses.some((s) => s.id === t.statusId) && <option value={t.statusId ?? ""}>{t.statusLabel}</option>}
          {t.statuses.map((s) => (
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
