import "server-only";
import { cache } from "react";
import { requireSection } from "@/lib/auth";
import { CS_PIPELINE, readCsDeals, readDealLinks, readOnboardingDeals, readStageHistory, readStages } from "@/lib/data/base";
import { loadOwnerDirectory } from "@/lib/owners";
import { buildCustomers, summarize, type Customer, type CustomersSummary, type Stage, type Waiting } from "./build";

// The CS Pipeline's At risk stage, and the Onboarding Pipeline's Handed to CS.
export const AT_RISK_STAGE = "4520909504";
export const HANDED_TO_CS_STAGE = "4498607814";

export type CustomersData = { customers: Customer[]; waiting: Waiting[]; stages: Stage[]; summary: CustomersSummary };

/** Every customer, the onboarding deals waiting for a CS deal, and the counts. */
export const loadCustomers = cache(async (now: Date = new Date()): Promise<CustomersData> => {
  await requireSection("customers", "company");
  const [cs, onboarding, stageRows, history, links, directory] = await Promise.all([readCsDeals(), readOnboardingDeals(), readStages(), readStageHistory(), readDealLinks(), loadOwnerDirectory()]);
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
  return { customers, waiting, stages, summary: summarize(customers, waiting, stages) };
});
