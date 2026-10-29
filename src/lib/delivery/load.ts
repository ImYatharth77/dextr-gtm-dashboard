import "server-only";
import { cache } from "react";
import { requireSection } from "@/lib/auth";
import { ONBOARDING_PIPELINE, readDealLinks, readDeals, readOnboardingDeals, readStageHistory, readStages } from "@/lib/data/base";
import { cachedRpcAll, SYNCED } from "@/lib/data/cached";
import { loadOwnerDirectory } from "@/lib/owners";
import { buildDelivery, summarize, type DeliverySummary, type Project, type Stage, type Waiting } from "./build";

// The Onboarding Pipeline's Go-live stage: reaching it counts as live.
export const GO_LIVE_STAGE = "4494421693";

export type DeliveryData = { projects: Project[]; waiting: Waiting[]; stages: Stage[]; summary: DeliverySummary };

/** Every onboarding project, the won deals waiting for one, and Home's summary. */
export const loadDelivery = cache(async (now: Date = new Date()): Promise<DeliveryData> => {
  await requireSection("delivery", "company");
  const [onboarding, sales, stageRows, history, links, summary, directory] = await Promise.all([
    readOnboardingDeals(),
    readDeals(),
    readStages(),
    readStageHistory(),
    readDealLinks(),
    cachedRpcAll<{ deal_id: number; last_touch_at: string | null; next_task_at: string | null }>(SYNCED, "deal_activity_summary", "deal_id"),
    loadOwnerDirectory(),
  ]);
  const stages: Stage[] = stageRows.filter((s) => s.pipeline_id === ONBOARDING_PIPELINE).map((s) => ({ id: s.id, label: s.label, order: s.display_order, closed: s.is_closed }));
  const { projects, waiting } = buildDelivery({
    projects: onboarding.map((d) => ({
      id: d.id,
      name: d.name,
      stageId: d.stage_id,
      deliveryOwnerId: d.delivery_owner_id,
      amount: d.amount,
      createdAt: d.created_at,
      startDate: d.start_date,
      targetDate: d.target_date,
      completedDate: d.completed_date,
      health: d.health,
      latestUpdate: d.latest_update,
    })),
    stages,
    history,
    summary,
    links: links.filter((l) => l.to_type === "deal" || l.to_type === "company"),
    sales: sales.map((d) => ({ id: d.id, name: d.name, stageId: d.stage_id, ownerId: d.owner_id, amount: d.amount })),
    names: new Map([...directory.values()].map((o) => [o.id, o.name])),
    now,
  });
  return { projects, waiting, stages, summary: summarize(projects, waiting, stages, history, GO_LIVE_STAGE) };
});
