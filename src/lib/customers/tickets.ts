// A customer's tickets: the HubSpot tickets on its CS deal (the Tickets card
// on the deal, in HubSpot's Support Pipeline). Pure, so the rules are tested
// (tickets.test.ts).

import { formatPacificDateTime, pacificDateKey } from "@/lib/time/pacific";

export type TicketRow = {
  id: number;
  subject: string | null;
  content: string | null;
  pipeline_id: string | null;
  stage_id: string | null;
  priority: string | null;
  owner_id: number | null;
  created_at: string | null;
  closed_at: string | null;
};

export type TicketStageRow = { id: string; pipeline_id: string; label: string; display_order: number; is_closed: boolean };

/** A status a ticket can move to, in its pipeline's order. */
export type TicketStatus = { id: string; label: string; closed: boolean };

export type CustomerTicket = {
  id: number;
  subject: string;
  content: string | null;
  statusId: string | null;
  statusLabel: string;
  closed: boolean;
  /** The statuses of the ticket's pipeline, for the picker. */
  statuses: TicketStatus[];
  priority: string | null;
  owner: string | null;
  /** Pacific dates. */
  openedOn: string | null;
  closedOn: string | null;
  /** Calendar days since it was opened, until it's closed. */
  openDays: number | null;
};

/** HubSpot's ticket priorities, most urgent first. */
export const PRIORITIES = ["URGENT", "HIGH", "MEDIUM", "LOW"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABELS: Record<string, string> = { URGENT: "Urgent", HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
const PRIORITY_ORDER: readonly string[] = PRIORITIES;

export const MAX_SUBJECT = 200;
export const MAX_DESCRIPTION = 5000;

/** A ticket to create on a customer's CS deal, from the form or a suggestion. */
export type NewTicket = {
  dealId: number;
  subject: string;
  description: string;
  priority: Priority | null;
  ownerId: number | null;
  /** The email it came from, linked to the ticket in HubSpot. */
  emailId: number | null;
  /** The suggestion being approved. */
  suggestionId: number | null;
};

const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

/** What's wrong with a new ticket, or null. The form shows it; the server checks it again. */
export function ticketProblem(t: NewTicket): string | null {
  // The server gets whatever the browser sent: check the shape first.
  if (typeof t !== "object" || t === null || typeof t.subject !== "string" || typeof t.description !== "string") return "Something in the form is out of date. Refresh the page.";
  if (!isId(t.dealId)) return "Unknown customer.";
  const subject = t.subject.trim();
  if (!subject) return "Give the ticket a name.";
  if (subject.length > MAX_SUBJECT) return `Keep the name under ${MAX_SUBJECT} characters.`;
  if (t.description.length > MAX_DESCRIPTION) return `Keep the description under ${MAX_DESCRIPTION.toLocaleString("en-US")} characters.`;
  if (t.priority !== null && !(PRIORITIES as readonly string[]).includes(t.priority)) return "Pick a priority from the list.";
  for (const id of [t.ownerId, t.emailId, t.suggestionId]) if (id !== null && !isId(id)) return "Something in the form is out of date. Refresh the page.";
  return null;
}

const DAY_MS = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** The pipelines' statuses in order, by pipeline id. */
export function statusesByPipeline(stages: TicketStageRow[]): Map<string, TicketStatus[]> {
  const out = new Map<string, TicketStatus[]>();
  for (const s of [...stages].sort((a, b) => a.display_order - b.display_order)) {
    (out.get(s.pipeline_id) ?? out.set(s.pipeline_id, []).get(s.pipeline_id)!).push({ id: s.id, label: s.label, closed: s.is_closed });
  }
  return out;
}

/** Whether a ticket is open: its status isn't a closed one. An unknown status counts as open, so it's never hidden. */
export function isOpen(t: Pick<TicketRow, "pipeline_id" | "stage_id">, statuses: Map<string, TicketStatus[]>): boolean {
  const s = (statuses.get(t.pipeline_id ?? "") ?? []).find((x) => x.id === t.stage_id);
  return !s?.closed;
}

/** Open tickets first (most urgent, then oldest), then closed ones (latest closed first). */
export function toTickets(tickets: TicketRow[], stages: TicketStageRow[], nameOf: (ownerId: number) => string | null, now: Date): CustomerTicket[] {
  const statuses = statusesByPipeline(stages);
  const today = pacificDateKey(now);
  const out = tickets.map((t): CustomerTicket => {
    const list = statuses.get(t.pipeline_id ?? "") ?? [];
    const status = list.find((s) => s.id === t.stage_id);
    const closed = Boolean(status?.closed);
    const openedOn = t.created_at ? pacificDateKey(t.created_at) : null;
    const closedOn = closed && t.closed_at ? pacificDateKey(t.closed_at) : null;
    return {
      id: t.id,
      subject: t.subject?.trim() || `Ticket ${t.id}`,
      content: t.content,
      statusId: t.stage_id,
      statusLabel: status?.label ?? "Unknown status",
      closed,
      statuses: list,
      priority: t.priority,
      owner: t.owner_id !== null ? nameOf(t.owner_id) : null,
      openedOn,
      closedOn,
      openDays: !closed && openedOn ? days(openedOn, today) : null,
    };
  });
  const rank = (p: string | null) => (p && PRIORITY_ORDER.includes(p) ? PRIORITY_ORDER.indexOf(p) : PRIORITY_ORDER.length);
  return out.sort((a, b) => {
    if (a.closed !== b.closed) return a.closed ? 1 : -1;
    if (!a.closed) return rank(a.priority) - rank(b.priority) || (a.openedOn ?? "").localeCompare(b.openedOn ?? "") || a.id - b.id;
    return (b.closedOn ?? "").localeCompare(a.closedOn ?? "") || b.id - a.id;
  });
}

/** Each CS deal's open tickets: how many, and how many days the oldest has been open. */
export type TicketCount = { open: number; oldestDays: number | null };

export function ticketCounts(
  tickets: Pick<TicketRow, "id" | "pipeline_id" | "stage_id" | "created_at">[],
  stages: TicketStageRow[],
  links: { from_id: number; to_id: number }[],
  dealIds: Set<number>,
  now: Date,
): Record<number, TicketCount> {
  const statuses = statusesByPipeline(stages);
  const today = pacificDateKey(now);
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const out: Record<number, TicketCount> = {};
  for (const l of links) {
    const t = byId.get(l.from_id);
    if (!t || !dealIds.has(l.to_id) || !isOpen(t, statuses)) continue;
    const c = (out[l.to_id] ??= { open: 0, oldestDays: null });
    c.open++;
    if (t.created_at) {
      const age = days(pacificDateKey(t.created_at), today);
      c.oldestDays = c.oldestDays === null ? age : Math.max(c.oldestDays, age);
    }
  }
  return out;
}

/** A ticket drafted from a customer's email: the thread's subject, and what they wrote. */
export function draftFromEmail(e: { subject: string; from: string | null; at: string; text: string }): { subject: string; description: string } {
  const head = `${e.from ?? "The customer"} wrote on ${formatPacificDateTime(e.at)} PT:\n\n`;
  const room = MAX_DESCRIPTION - head.length;
  const text = e.text.trim() || "(The email has no text.)";
  return {
    subject: e.subject.trim().slice(0, MAX_SUBJECT),
    description: head + (text.length > room ? `${text.slice(0, room - 1)}…` : text),
  };
}
