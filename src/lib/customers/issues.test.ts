import { describe, expect, it } from "vitest";
import { issueCounts, isOpen, statusesByPipeline, toIssues, type TicketRow, type TicketStageRow } from "./issues";

const STAGES: TicketStageRow[] = [
  { id: "4", pipeline_id: "0", label: "Closed", display_order: 3, is_closed: true },
  { id: "1", pipeline_id: "0", label: "New", display_order: 0, is_closed: false },
  { id: "3", pipeline_id: "0", label: "Waiting on us", display_order: 2, is_closed: false },
  { id: "2", pipeline_id: "0", label: "Waiting on contact", display_order: 1, is_closed: false },
];

const ticket = (t: Partial<TicketRow>): TicketRow => ({
  id: 1,
  subject: "Payment issue",
  content: null,
  pipeline_id: "0",
  stage_id: "1",
  priority: null,
  owner_id: null,
  created_at: "2026-11-20T18:00:00Z",
  closed_at: null,
  ...t,
});

// Nov 24, 2026, 10 AM Pacific.
const NOW = new Date("2026-11-24T18:00:00Z");
const names = (id: number) => (id === 7 ? "Sydnie Suskind" : null);

describe("statuses", () => {
  it("lists each pipeline's statuses in HubSpot's order", () => {
    expect(statusesByPipeline(STAGES).get("0")!.map((s) => s.label)).toEqual(["New", "Waiting on contact", "Waiting on us", "Closed"]);
  });
  it("only a closed status is closed; an unknown one counts as open", () => {
    const s = statusesByPipeline(STAGES);
    expect(isOpen({ pipeline_id: "0", stage_id: "3" }, s)).toBe(true);
    expect(isOpen({ pipeline_id: "0", stage_id: "4" }, s)).toBe(false);
    expect(isOpen({ pipeline_id: "0", stage_id: "99" }, s)).toBe(true);
  });
});

describe("toIssues", () => {
  it("names the status and owner, and counts Pacific days open", () => {
    const [i] = toIssues([ticket({ owner_id: 7, priority: "HIGH" })], STAGES, names, NOW);
    expect(i).toMatchObject({ subject: "Payment issue", statusLabel: "New", closed: false, owner: "Sydnie Suskind", openedOn: "2026-11-20", openDays: 4, priority: "HIGH" });
    expect(i.statuses).toHaveLength(4);
  });
  it("a closed issue has a closed date and no days open", () => {
    const [i] = toIssues([ticket({ stage_id: "4", closed_at: "2026-11-23T20:00:00Z" })], STAGES, names, NOW);
    expect(i).toMatchObject({ closed: true, closedOn: "2026-11-23", openDays: null });
  });
  it("open first, most urgent then oldest; closed last, latest closed first", () => {
    const list = toIssues(
      [
        ticket({ id: 1, priority: "LOW", created_at: "2026-11-01T18:00:00Z" }),
        ticket({ id: 2, priority: "URGENT", created_at: "2026-11-22T18:00:00Z" }),
        ticket({ id: 3, priority: null, created_at: "2026-11-02T18:00:00Z" }),
        ticket({ id: 4, priority: "LOW", created_at: "2026-11-10T18:00:00Z" }),
        ticket({ id: 5, stage_id: "4", closed_at: "2026-11-05T18:00:00Z" }),
        ticket({ id: 6, stage_id: "4", closed_at: "2026-11-15T18:00:00Z" }),
      ],
      STAGES,
      names,
      NOW,
    );
    expect(list.map((i) => i.id)).toEqual([2, 1, 4, 3, 6, 5]);
  });
  it("a ticket with no subject still has a name", () => {
    expect(toIssues([ticket({ id: 42, subject: "  " })], STAGES, names, NOW)[0].subject).toBe("Ticket 42");
  });
});

describe("issueCounts", () => {
  it("counts open tickets on CS deals and the oldest one's age", () => {
    const tickets = [
      ticket({ id: 1, created_at: "2026-11-10T18:00:00Z" }),
      ticket({ id: 2, created_at: "2026-11-20T18:00:00Z" }),
      ticket({ id: 3, stage_id: "4" }),
      ticket({ id: 4 }),
    ];
    const links = [
      { from_id: 1, to_id: 100 },
      { from_id: 2, to_id: 100 },
      { from_id: 3, to_id: 100 },
      // On a deal that isn't a CS deal.
      { from_id: 4, to_id: 200 },
      // A ticket that's gone.
      { from_id: 9, to_id: 100 },
    ];
    expect(issueCounts(tickets, STAGES, links, new Set([100]), NOW)).toEqual({ 100: { open: 2, oldestDays: 14 } });
  });
});
