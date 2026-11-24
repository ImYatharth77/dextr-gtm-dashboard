// A customer's issues: the HubSpot tickets on its CS deal (the Tickets card
// on the deal, in HubSpot's Support Pipeline). Pure, so the rules are tested
// (issues.test.ts).

import { pacificDateKey } from "@/lib/time/pacific";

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
export type IssueStatus = { id: string; label: string; closed: boolean };

export type Issue = {
  id: number;
  subject: string;
  content: string | null;
  statusId: string | null;
  statusLabel: string;
  closed: boolean;
  /** The statuses of the ticket's pipeline, for the picker. */
  statuses: IssueStatus[];
  priority: string | null;
  owner: string | null;
  /** Pacific dates. */
  openedOn: string | null;
  closedOn: string | null;
  /** Calendar days since it was opened, until it's closed. */
  openDays: number | null;
};

export const PRIORITY_LABELS: Record<string, string> = { URGENT: "Urgent", HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
const PRIORITY_ORDER = ["URGENT", "HIGH", "MEDIUM", "LOW"];

const DAY_MS = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** The pipelines' statuses in order, by pipeline id. */
export function statusesByPipeline(stages: TicketStageRow[]): Map<string, IssueStatus[]> {
  const out = new Map<string, IssueStatus[]>();
  for (const s of [...stages].sort((a, b) => a.display_order - b.display_order)) {
    (out.get(s.pipeline_id) ?? out.set(s.pipeline_id, []).get(s.pipeline_id)!).push({ id: s.id, label: s.label, closed: s.is_closed });
  }
  return out;
}

/** Whether a ticket is open: its status isn't a closed one. An unknown status counts as open, so it's never hidden. */
export function isOpen(t: Pick<TicketRow, "pipeline_id" | "stage_id">, statuses: Map<string, IssueStatus[]>): boolean {
  const s = (statuses.get(t.pipeline_id ?? "") ?? []).find((x) => x.id === t.stage_id);
  return !s?.closed;
}

/** Open issues first (most urgent, then oldest), then closed ones (latest closed first). */
export function toIssues(tickets: TicketRow[], stages: TicketStageRow[], nameOf: (ownerId: number) => string | null, now: Date): Issue[] {
  const statuses = statusesByPipeline(stages);
  const today = pacificDateKey(now);
  const issues = tickets.map((t): Issue => {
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
  return issues.sort((a, b) => {
    if (a.closed !== b.closed) return a.closed ? 1 : -1;
    if (!a.closed) return rank(a.priority) - rank(b.priority) || (a.openedOn ?? "").localeCompare(b.openedOn ?? "") || a.id - b.id;
    return (b.closedOn ?? "").localeCompare(a.closedOn ?? "") || b.id - a.id;
  });
}

/** Each CS deal's open issues: how many, and how many days the oldest has been open. */
export type IssueCount = { open: number; oldestDays: number | null };

export function issueCounts(
  tickets: Pick<TicketRow, "id" | "pipeline_id" | "stage_id" | "created_at">[],
  stages: TicketStageRow[],
  links: { from_id: number; to_id: number }[],
  dealIds: Set<number>,
  now: Date,
): Record<number, IssueCount> {
  const statuses = statusesByPipeline(stages);
  const today = pacificDateKey(now);
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const out: Record<number, IssueCount> = {};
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
