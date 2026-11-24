import { describe, expect, it } from "vitest";
import { draftFromEmail, isOpen, statusesByPipeline, ticketCounts, ticketProblem, toTickets, type NewTicket, type TicketRow, type TicketStageRow } from "./tickets";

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

describe("toTickets", () => {
  it("names the status and owner, and counts Pacific days open", () => {
    const [i] = toTickets([ticket({ owner_id: 7, priority: "HIGH" })], STAGES, names, NOW);
    expect(i).toMatchObject({ subject: "Payment issue", statusLabel: "New", closed: false, owner: "Sydnie Suskind", openedOn: "2026-11-20", openDays: 4, priority: "HIGH" });
    expect(i.statuses).toHaveLength(4);
  });
  it("a closed ticket has a closed date and no days open", () => {
    const [i] = toTickets([ticket({ stage_id: "4", closed_at: "2026-11-23T20:00:00Z" })], STAGES, names, NOW);
    expect(i).toMatchObject({ closed: true, closedOn: "2026-11-23", openDays: null });
  });
  it("open first, most urgent then oldest; closed last, latest closed first", () => {
    const list = toTickets(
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
    expect(toTickets([ticket({ id: 42, subject: "  " })], STAGES, names, NOW)[0].subject).toBe("Ticket 42");
  });
});

describe("ticketCounts", () => {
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
    expect(ticketCounts(tickets, STAGES, links, new Set([100]), NOW)).toEqual({ 100: { open: 2, oldestDays: 14 } });
  });
});

describe("ticketProblem", () => {
  const ok: NewTicket = { dealId: 100, subject: "No-show charges fail", description: "", priority: null, ownerId: null, emailId: null, suggestionId: null };
  it("accepts a named ticket", () => {
    expect(ticketProblem(ok)).toBeNull();
    expect(ticketProblem({ ...ok, priority: "URGENT", ownerId: 7, emailId: 9, suggestionId: 3 })).toBeNull();
  });
  it("needs a name, within the limits", () => {
    expect(ticketProblem({ ...ok, subject: "   " })).toBe("Give the ticket a name.");
    expect(ticketProblem({ ...ok, subject: "x".repeat(201) })).toContain("under 200");
    expect(ticketProblem({ ...ok, description: "x".repeat(5001) })).toContain("under 5,000");
  });
  it("turns away a made-up priority or id", () => {
    expect(ticketProblem({ ...ok, priority: "SOON" as never })).toBe("Pick a priority from the list.");
    expect(ticketProblem({ ...ok, dealId: 0 })).toBe("Unknown customer.");
    expect(ticketProblem({ ...ok, ownerId: 1.5 })).toContain("Refresh the page");
  });
});

describe("draftFromEmail", () => {
  it("names who wrote and when, in Pacific time", () => {
    const d = draftFromEmail({ subject: " Payment issue ", from: "michael@thehendersonnc.com", at: "2026-11-24T17:00:00Z", text: "We can't charge no-shows." });
    expect(d).toEqual({ subject: "Payment issue", description: "michael@thehendersonnc.com wrote on Nov 24, 9:00 AM PT:\n\nWe can't charge no-shows." });
  });
  it("fits a long email in the description limit", () => {
    const d = draftFromEmail({ subject: "x", from: null, at: "2026-11-24T17:00:00Z", text: "y".repeat(9000) });
    expect(d.description.length).toBe(5000);
    expect(d.description.startsWith("The customer wrote")).toBe(true);
  });
});
