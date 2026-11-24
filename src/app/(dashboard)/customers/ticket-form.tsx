"use client";

import { useId, useState, useTransition } from "react";
import { MAX_DESCRIPTION, MAX_SUBJECT, PRIORITIES, PRIORITY_LABELS, ticketProblem, type NewTicket, type Priority } from "@/lib/customers/tickets";
import { hubspotTicketUrl } from "@/lib/hubspot/links";
import { createTicket } from "./actions";
import styles from "./customers.module.css";

// The form that creates a ticket on a customer's CS deal in HubSpot. Used for
// a new ticket, a ticket from an email in the timeline, and an approved
// suggestion (then it's filled in from Claude's draft and can be changed).

export type OwnerOption = { id: number; name: string };

export type TicketDraft = {
  subject: string;
  description: string;
  priority: Priority | null;
  ownerId: number | null;
  emailId: number | null;
  suggestionId: number | null;
};

export const EMPTY_DRAFT: Omit<TicketDraft, "ownerId"> = { subject: "", description: "", priority: null, emailId: null, suggestionId: null };

export function TicketForm({
  dealId,
  owners,
  draft,
  submitLabel = "Create ticket",
  onCancel,
  onCreated,
  onGone,
}: {
  dealId: number;
  owners: OwnerOption[];
  draft: TicketDraft;
  submitLabel?: string;
  onCancel: () => void;
  /** After it's created: the ticket, and anything that only partly worked. */
  onCreated: (ticket: { id: number; subject: string; warning?: string }) => void;
  /** The suggestion it came from was handled by someone else meanwhile (its card goes, so the message can't stay here). */
  onGone?: (message: string) => void;
}) {
  const ids = useId();
  const [subject, setSubject] = useState(draft.subject);
  const [description, setDescription] = useState(draft.description);
  const [priority, setPriority] = useState<Priority | null>(draft.priority);
  const [ownerId, setOwnerId] = useState<number | null>(draft.ownerId !== null && owners.some((o) => o.id === draft.ownerId) ? draft.ownerId : null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () => {
    const input: NewTicket = { dealId, subject, description, priority, ownerId, emailId: draft.emailId, suggestionId: draft.suggestionId };
    const problem = ticketProblem(input);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    start(async () => {
      const r = await createTicket(input);
      if (r.gone && r.error && onGone) onGone(r.error);
      else if (r.error || r.id === undefined) setError(r.error ?? "Couldn't create the ticket.");
      else onCreated({ id: r.id, subject: subject.trim(), warning: r.warning });
    });
  };

  return (
    <form
      className={styles.ticketForm}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="field">
        <label htmlFor={`${ids}-subject`}>Ticket name</label>
        <input
          id={`${ids}-subject`}
          className="input"
          value={subject}
          maxLength={MAX_SUBJECT}
          placeholder="Can't charge no-shows after the ResNexus switch"
          onChange={(e) => {
            setSubject(e.target.value);
            setError(null);
          }}
          aria-describedby={error ? `${ids}-error` : undefined}
          aria-invalid={error === "Give the ticket a name." || undefined}
          required
          autoFocus
        />
      </div>
      <div className="field">
        <label htmlFor={`${ids}-description`}>Description</label>
        <textarea
          id={`${ids}-description`}
          className="input"
          rows={5}
          value={description}
          maxLength={MAX_DESCRIPTION}
          placeholder="What the customer reported, and what they're waiting for"
          onChange={(e) => {
            setDescription(e.target.value);
            setError(null);
          }}
        />
      </div>
      <div className={styles.ticketFormRow}>
        <div className="field">
          <label htmlFor={`${ids}-priority`}>Priority</label>
          <select id={`${ids}-priority`} className="input" value={priority ?? ""} onChange={(e) => setPriority((e.target.value || null) as Priority | null)}>
            <option value="">Not set</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABELS[p]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${ids}-owner`}>Owner</label>
          <select id={`${ids}-owner`} className="input" value={ownerId ?? ""} onChange={(e) => setOwnerId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">No owner</option>
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      {error && (
        <p id={`${ids}-error`} role="alert" className="error-text small" style={{ margin: 0 }}>
          {error}
        </p>
      )}
      <div className={styles.ticketFormActions}>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Creating in HubSpot…" : submitLabel}
        </button>
        <button type="button" className="btn btn-outline" disabled={pending} onClick={onCancel}>
          Cancel
        </button>
        <span className="muted small">It&apos;s created in HubSpot on this customer&apos;s deal, at New.</span>
      </div>
    </form>
  );
}

/** A message that outlives the card it came from: a suggestion handled elsewhere, or settled. */
export function Notice({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <div role="status" className="notice" style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", alignItems: "baseline" }}>
      <span>{text}</span>
      <button type="button" className="btn-link small" onClick={onClose}>
        Close
      </button>
    </div>
  );
}

/** "Created …" after a ticket is made, with a link to it in HubSpot. */
export function CreatedNote({ ticket, onClose }: { ticket: { id: number; subject: string; warning?: string }; onClose: () => void }) {
  return (
    <div role="status" className={ticket.warning ? "notice" : "notice notice-good"} style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", alignItems: "baseline" }}>
      <span>
        Created &ldquo;{ticket.subject}&rdquo;.{" "}
        <a href={hubspotTicketUrl(ticket.id)} target="_blank" rel="noreferrer">
          Open it in HubSpot
        </a>
      </span>
      {ticket.warning && <span className="small">{ticket.warning}</span>}
      <button type="button" className="btn-link small" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
