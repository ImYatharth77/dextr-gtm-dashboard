"use client";

import { useState, useTransition, type CSSProperties, type ReactNode } from "react";
import type { TimelineItem } from "@/lib/activity/account";
import { emailThreads, latestFromCustomer, type EmailMessage, type EmailThread } from "@/lib/activity/threads";
import { draftFromEmail } from "@/lib/customers/tickets";
import { CALL_OUTCOMES, callLength } from "@/lib/hubspot/dispositions";
import { formatPacificDateTime } from "@/lib/time/pacific";
import { LinkedText } from "@/components/linked-text";
import { CreatedNote, TicketForm, type OwnerOption } from "../../customers/ticket-form";
import { summarizeThread } from "./thread-actions";

/** On a customer's page: emails can be turned into a ticket on its CS deal. */
export type TicketTarget = { dealId: number; owners: OwnerOption[]; defaultOwnerId: number | null };

const FILTERS: { key: string; label: string; kinds: TimelineItem["kind"][] }[] = [
  { key: "all", label: "All", kinds: ["call", "email", "meeting", "note", "task", "stage"] },
  { key: "call", label: "Calls", kinds: ["call"] },
  { key: "email", label: "Emails", kinds: ["email"] },
  { key: "meeting", label: "Meetings", kinds: ["meeting"] },
  { key: "note", label: "Notes and tasks", kinds: ["note", "task"] },
  { key: "stage", label: "Stage changes", kinds: ["stage"] },
];
const KIND_LABEL: Record<TimelineItem["kind"], string> = { call: "Call", email: "Email", meeting: "Meeting", note: "Note", task: "Task", stage: "Stage change" };

const BOX: CSSProperties = { whiteSpace: "pre-line", overflowWrap: "anywhere", color: "var(--ink)", background: "var(--surface-tint)", border: "1px solid var(--line-soft)", animation: "rise 200ms var(--ease) both", borderRadius: "var(--radius)", padding: "12px 14px" };
const LINK: CSSProperties = { alignSelf: "flex-start", minHeight: 32, padding: 0 };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function what(i: TimelineItem): string {
  switch (i.kind) {
    case "call": {
      const parts = [i.direction?.toLowerCase(), i.details.disposition ? CALL_OUTCOMES[i.details.disposition]?.toLowerCase() : undefined, callLength(i.durationMs)].filter(Boolean);
      // Calls only in Aircall (not logged in HubSpot) say so.
      if (i.details.source === "aircall") parts.push("from Aircall, not in HubSpot");
      return parts.length ? `, ${parts.join(", ")}` : "";
    }
    case "email":
      return `${i.direction === "INCOMING_EMAIL" ? " received" : " sent"} "${i.title ?? "(no subject)"}"`;
    case "meeting":
      return `: ${i.title ?? "Meeting"}${i.durationMs ? `, ${Math.round(i.durationMs / 60000)} min` : ""}`;
    case "task":
      return `: ${i.title ?? "Task"}${i.status ? ` (${i.status.toLowerCase().replace(/_/g, " ")})` : ""}`;
    case "note":
      return "";
    case "stage":
      return i.fromStage ? ` moved the ${i.dealLabel ?? "deal"} from ${i.fromStage} to ${i.toStage}` : ` created the ${i.dealLabel ?? "deal"} at ${i.toStage}`;
  }
}

/** "Sydnie" for a Dextr address, the address itself for anyone else. */
function sender(address: string | null, fromUs: boolean): string {
  if (!address) return fromUs ? "Dextr" : "Unknown sender";
  const [local, domain] = address.split("@");
  if (domain?.toLowerCase() === "dextr.ai") return local.split(/[._-]/)[0].replace(/^./, (c) => c.toUpperCase());
  return address;
}

/** "Oct 22" or "Oct 22 – Oct 28". */
function span(firstAt: string, lastAt: string): string {
  const day = (at: string) => formatPacificDateTime(at).split(",")[0];
  const [a, b] = [day(firstAt), day(lastAt)];
  return a === b ? a : `${a} – ${b}`;
}

type Entry = { kind: "item"; at: string; item: TimelineItem } | { kind: "thread"; at: string; thread: EmailThread };

export function Timeline({ items, ticketTarget }: { items: TimelineItem[]; ticketTarget?: TicketTarget }) {
  const [filter, setFilter] = useState("all");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [openThreads, setOpenThreads] = useState<Set<string>>(new Set());
  const [otherOpen, setOtherOpen] = useState(false);
  const kinds = FILTERS.find((f) => f.key === filter)!.kinds;

  const threads = emailThreads(items);
  const conversations = threads.filter((t) => !t.other);
  const other = threads.filter((t) => t.other);
  const showEmail = kinds.includes("email");
  const entries: Entry[] = [
    ...items.filter((i) => i.kind !== "email" && kinds.includes(i.kind)).map((item) => ({ kind: "item" as const, at: item.at, item })),
    ...(showEmail ? conversations.map((thread) => ({ kind: "thread" as const, at: thread.lastAt, thread })) : []),
  ].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));

  const toggleThread = (key: string) =>
    setOpenThreads((p) => {
      const next = new Set(p);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <section className="section" style={{ gap: 14 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
        <h2>Activity</h2>
        <div role="group" aria-label="Activity type" className="chip-row">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" className="chip" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <ol style={{ listStyle: "none", margin: 0, padding: 0, borderTop: "1px solid var(--line)" }}>
        {entries.map((e) =>
          e.kind === "thread" ? (
            <ThreadRow key={e.thread.key} thread={e.thread} open={openThreads.has(e.thread.key)} onToggle={() => toggleThread(e.thread.key)} ticketTarget={ticketTarget} />
          ) : (
            <ItemRow key={e.item.key} item={e.item} open={openKey === e.item.key} onToggle={() => setOpenKey(openKey === e.item.key ? null : e.item.key)} />
          ),
        )}
        {showEmail && other.length > 0 && (
          <li className="timeline-row">
            <div className="muted" style={{ whiteSpace: "nowrap" }}>
              {span(other.at(-1)!.firstAt, other[0].lastAt)}
            </div>
            <div>
              <span className="badge">Other mail</span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
              <div>
                <span style={{ fontWeight: 500 }}>{plural(other.length, "newsletter or automated email", "newsletters and automated emails")}</span>
                <span className="muted"> that nobody at Dextr replied to</span>
              </div>
              <button type="button" className="btn-link" style={LINK} aria-expanded={otherOpen} onClick={() => setOtherOpen(!otherOpen)}>
                {otherOpen ? "Hide them" : "Show them"}
              </button>
              {otherOpen && (
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 }}>
                  {other.map((t) => (
                    <Message key={t.key} message={t.messages[0]} subject={t.subject} />
                  ))}
                </ul>
              )}
            </div>
          </li>
        )}
        {entries.length === 0 && !(showEmail && other.length) && (
          <li className="muted" style={{ padding: "14px 4px" }}>
            Nothing of this type logged.
          </li>
        )}
      </ol>
    </section>
  );
}

function ItemRow({ item: i, open, onToggle }: { item: TimelineItem; open: boolean; onToggle: () => void }) {
  return (
    <li className="timeline-row">
      <div className="muted" style={{ whiteSpace: "nowrap" }}>
        {formatPacificDateTime(i.at)}
      </div>
      <div>
        <span className="badge">{KIND_LABEL[i.kind]}</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
        <div style={{ overflowWrap: "anywhere" }}>
          <span style={{ fontWeight: 500 }}>{i.who ?? (i.kind === "stage" ? "HubSpot" : "Someone")}</span>
          <span style={{ color: "var(--ink-2)" }}>{what(i)}</span>
        </div>
        {i.body && (
          <>
            <button type="button" className="btn-link" style={LINK} aria-expanded={open} onClick={onToggle}>
              {open ? "Hide details" : "Show details"}
            </button>
            {open && (
              <div style={BOX}>
                <LinkedText text={i.body} />
              </div>
            )}
          </>
        )}
      </div>
    </li>
  );
}

/** One email conversation: its subject, who wrote, who wrote last, and its emails oldest first. */
function ThreadRow({ thread: t, open, onToggle, ticketTarget }: { thread: EmailThread; open: boolean; onToggle: () => void; ticketTarget?: TicketTarget }) {
  const [pending, start] = useTransition();
  const [summary, setSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [makingTicket, setMakingTicket] = useState(false);
  const [created, setCreated] = useState<{ id: number; subject: string; warning?: string } | null>(null);
  const last = t.messages.at(-1)!;
  const people = [...new Set(t.messages.map((m) => sender(m.from, m.fromUs)))];

  const summarize = () => {
    setError(null);
    start(async () => {
      const r = await summarizeThread(t.messages.map((m) => m.id));
      if (r.error) setError(r.error);
      else setSummary(r.summary ?? null);
    });
  };

  return (
    <li className="timeline-row">
      <div className="muted" style={{ whiteSpace: "nowrap" }}>
        {formatPacificDateTime(t.lastAt)}
      </div>
      <div>
        <span className="badge">Email</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
        <div style={{ fontWeight: 500, overflowWrap: "anywhere" }}>{t.subject}</div>
        <div className="muted small" style={{ overflowWrap: "anywhere" }}>
          {[t.messages.length > 1 ? plural(t.messages.length, "email") : null, span(t.firstAt, t.lastAt), people.join(", ")].filter(Boolean).join(" · ")}
        </div>
        <div className="small" style={{ color: "var(--ink-2)" }}>
          {last.fromUs ? "Dextr wrote last" : "They wrote last"}: {sender(last.from, last.fromUs)}, {formatPacificDateTime(last.at)}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 18px" }}>
          <button type="button" className="btn-link" style={LINK} aria-expanded={open} onClick={onToggle}>
            {open ? "Hide conversation" : t.messages.length > 1 ? "Show conversation" : "Show email"}
          </button>
          {!summary && (
            <button type="button" className="btn-link" style={LINK} disabled={pending} onClick={summarize}>
              {pending ? "Summarizing…" : "Summarize thread"}
            </button>
          )}
          {ticketTarget && !makingTicket && !created && (
            <button type="button" className="btn-link" style={LINK} onClick={() => setMakingTicket(true)}>
              Create ticket
            </button>
          )}
        </div>
        {created && <CreatedNote ticket={created} onClose={() => setCreated(null)} />}
        {ticketTarget && makingTicket && (
          <ThreadTicketForm
            thread={t}
            target={ticketTarget}
            onCancel={() => setMakingTicket(false)}
            onCreated={(c) => {
              setMakingTicket(false);
              setCreated(c);
            }}
          />
        )}
        {error && (
          <span role="alert" className="error-text small">
            {error}
          </span>
        )}
        {summary && (
          <div style={{ ...BOX, display: "flex", flexDirection: "column", gap: 6 }}>
            <div className="muted small">Summary by Claude. Check the emails before acting on it.</div>
            <div>{summary}</div>
          </div>
        )}
        {open && (
          <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 }}>
            {t.messages.map((m) => (
              <Message key={m.key} message={m} />
            ))}
          </ol>
        )}
      </div>
    </li>
  );
}

/** One email: who to whom and when, its own text, and the quoted history on request. */
function Message({ message: m, subject }: { message: EmailMessage; subject?: string }) {
  const [full, setFull] = useState(false);
  const [open, setOpen] = useState(!subject);
  const quoted = m.full !== m.text;
  let body: ReactNode = null;
  if (open) {
    body = (
      <div style={BOX}>
        <LinkedText text={(full ? m.full : m.text) || "HubSpot logged this email without its text. The replies after it quote it."} />
        {quoted && (
          <div style={{ marginTop: 8 }}>
            <button type="button" className="btn-link small" style={LINK} onClick={() => setFull(!full)}>
              {full ? "Hide the earlier emails it quotes" : "Show the earlier emails it quotes"}
            </button>
          </div>
        )}
      </div>
    );
  }
  return (
    <li style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div className="small" style={{ overflowWrap: "anywhere" }}>
        <span style={{ fontWeight: 500 }}>{sender(m.from, m.fromUs)}</span>
        {m.to && <span className="muted"> to {m.to.split(";").map((a) => sender(a.trim(), /@dextr\.ai$/i.test(a.trim()))).join(", ")}</span>}
        <span className="muted"> · {formatPacificDateTime(m.at)}</span>
        {subject && <span> · {subject}</span>}
      </div>
      {subject && (
        <button type="button" className="btn-link small" style={LINK} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide email" : "Show email"}
        </button>
      )}
      {body}
    </li>
  );
}

/** A ticket from this thread: drafted from the customer's latest email, linked to it in HubSpot. */
function ThreadTicketForm({ thread, target, onCancel, onCreated }: { thread: EmailThread; target: TicketTarget; onCancel: () => void; onCreated: (c: { id: number; subject: string; warning?: string }) => void }) {
  const m = latestFromCustomer(thread);
  const draft = draftFromEmail({ subject: thread.subject, from: m.from, at: m.at, text: m.text });
  return (
    <TicketForm
      dealId={target.dealId}
      owners={target.owners}
      draft={{ ...draft, priority: null, ownerId: target.defaultOwnerId, emailId: m.id, suggestionId: null }}
      submitLabel="Create ticket from this email"
      onCancel={onCancel}
      onCreated={onCreated}
    />
  );
}
