// Starting onboarding: the rules for the onboarding deal the dashboard creates
// in HubSpot from a won sales deal. Pure, so they're unit-tested
// (onboarding-deal.test.ts); lib/delivery/start.ts talks to HubSpot.

import { ONBOARDING_PIPELINE } from "@/lib/data/base";

export const NAME_MAX = 200;

/** "Harbor Inn – Onboarding": the company's name if the won deal has one, else the deal's. */
export function suggestedName(saleName: string, companyName: string | null): string {
  return `${(companyName ?? saleName).trim()} – Onboarding`;
}

/** The Onboarding Pipeline's first open stage (Requirement collection). */
export function firstStage(stages: { id: string; pipeline_id: string; display_order: number; is_closed: boolean }[]): string | null {
  return stages.filter((s) => s.pipeline_id === ONBOARDING_PIPELINE && !s.is_closed).sort((a, b) => a.display_order - b.display_order)[0]?.id ?? null;
}

/**
 * The new deal's fields. The chosen person is both its Deal owner and its
 * Delivery owner. Amount stays blank: the dashboard uses the won deal's, and
 * HubSpot's all-pipeline totals don't count the fee twice.
 */
export function onboardingProperties(o: { name: string; ownerId: number; stageId: string }): Record<string, string> {
  return { dealname: o.name, pipeline: ONBOARDING_PIPELINE, dealstage: o.stageId, hubspot_owner_id: String(o.ownerId), delivery_owner: String(o.ownerId) };
}

/** What's wrong with the form, or null. */
export function startProblem(o: { saleId: number; ownerId: number; name: string }, activeOwnerIds: Set<number>): string | null {
  if (!Number.isSafeInteger(o.saleId) || o.saleId <= 0) return "Unknown won deal.";
  if (!activeOwnerIds.has(o.ownerId)) return "Choose who owns the onboarding.";
  if (!o.name.trim()) return "Give the onboarding deal a name.";
  if (o.name.length > NAME_MAX) return `Keep the name under ${NAME_MAX} characters.`;
  return null;
}
