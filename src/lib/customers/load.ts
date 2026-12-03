import "server-only";
import { cache } from "react";
import { requireSection } from "@/lib/auth";
import { CS_PIPELINE, readChecklistDone, readChecklistTasks, readCsDeals, readDealLinks, readOnboardingDeals, readStageHistory, readStages, readTicketLinks, readTickets, readTicketStages } from "@/lib/data/base";
import { loadOwnerDirectory } from "@/lib/owners";
import { pacificDateKey } from "@/lib/time/pacific";
import { buildCustomers, summarize, type Customer, type CustomersSummary, type Stage, type Waiting } from "./build";
import { splitBySegment, type SegmentId } from "./segments";
import { activeTasks, checklistFor, type Checklist, type ChecklistTask } from "./checklist";
import { ticketCounts, type TicketCount } from "./tickets";

// The CS Pipeline's At risk stage, and the Onboarding Pipeline's Handed to CS.
export const AT_RISK_STAGE = "4520909504";
export const HANDED_TO_CS_STAGE = "4498607814";

export type CustomersData = {
  customers: Customer[];
  waiting: Waiting[];
  stages: Stage[];
  summary: CustomersSummary;
  /** The quarterly checklist's tasks, in order. */
  tasks: ChecklistTask[];
  /** Each customer's checklist for its current quarter, by CS deal id. */
  checklists: Record<number, Checklist>;
  /** Each customer's open tickets (on its CS deal in HubSpot), by CS deal id. */
  ticketCounts: Record<number, TicketCount>;
  /** How many CS deals have no segment set (only counted when a segment is asked for). */
  noSegment: number;
};

/**
 * Every customer, the onboarding deals waiting for a CS deal, and the counts.
 * With a segment, only that segment's CS deals (lib/customers/segments.ts);
 * without one, every CS deal (Home and the chat).
 */
export const loadCustomers = cache(async (now: Date = new Date(), segment?: SegmentId): Promise<CustomersData> => {
  await requireSection("customers", "company");
  const [allCs, onboarding, stageRows, history, links, directory, taskRows, doneRows, tickets, ticketStages, ticketLinks] = await Promise.all([
    readCsDeals(),
    readOnboardingDeals(),
    readStages(),
    readStageHistory(),
    readDealLinks(),
    loadOwnerDirectory(),
    readChecklistTasks(),
    readChecklistDone(),
    readTickets(),
    readTicketStages(),
    readTicketLinks(),
  ]);
  const { inSegment: cs, noSegment } = segment ? splitBySegment(allCs, segment) : { inSegment: allCs, noSegment: 0 };
  const stages: Stage[] = stageRows.filter((s) => s.pipeline_id === CS_PIPELINE).map((s) => ({ id: s.id, label: s.label, order: s.display_order, closed: s.is_closed }));
  const { customers, waiting } = buildCustomers({
    customers: cs.map((d) => ({
      id: d.id,
      name: d.name,
      stageId: d.stage_id,
      ownerId: d.owner_id,
      liveSince: d.cs_live_since,
      asks: {
        review: { status: d.cs_review_status, askedOn: d.cs_review_asked_on },
        testimonial: { status: d.cs_testimonial_status, askedOn: d.cs_testimonial_asked_on },
        upsell: { status: d.cs_upsell_status, askedOn: d.cs_upsell_asked_on },
      },
    })),
    stages,
    atRiskStageId: AT_RISK_STAGE,
    onboarding: onboarding.map((d) => ({ id: d.id, name: d.name, stageId: d.stage_id, deliveryOwnerId: d.delivery_owner_id })),
    handedStageId: HANDED_TO_CS_STAGE,
    history,
    links: links.filter((l) => l.to_type === "deal" || l.to_type === "company"),
    names: new Map([...directory.values()].map((o) => [o.id, o.name])),
    now,
  });
  // Quarters run from the day each CS deal was created, on Pacific dates.
  const today = pacificDateKey(now);
  const tasks = activeTasks(taskRows);
  const checklists: Record<number, Checklist> = {};
  for (const d of cs) {
    const done = doneRows.filter((r) => r.deal_id === d.id);
    checklists[d.id] = checklistFor(d.created_at ? pacificDateKey(d.created_at) : today, today, tasks, done);
  }
  const counts = ticketCounts(tickets, ticketStages, ticketLinks, new Set(cs.map((d) => d.id)), now);
  return { customers, waiting, stages, summary: summarize(customers, waiting, stages), tasks, checklists, ticketCounts: counts, noSegment };
});
