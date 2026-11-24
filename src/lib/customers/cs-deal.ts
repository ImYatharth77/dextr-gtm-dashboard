// Starting Customer Success: the rules for the CS deal the dashboard creates
// in HubSpot from an onboarding deal handed to CS. Pure, so they're
// unit-tested (cs-deal.test.ts); lib/customers/start.ts talks to HubSpot.
// The counterpart of lib/delivery/onboarding-deal.ts.

import { CS_PIPELINE } from "@/lib/data/base";

export { suggestedCsName } from "./cs-name";

export const NAME_MAX = 200;

/** The CS Pipeline's first open stage (Active). */
export function firstCsStage(stages: { id: string; pipeline_id: string; display_order: number; is_closed: boolean }[]): string | null {
  return stages.filter((s) => s.pipeline_id === CS_PIPELINE && !s.is_closed).sort((a, b) => a.display_order - b.display_order)[0]?.id ?? null;
}

/**
 * The new deal's fields: the chosen person is its Deal owner, and Live since
 * is the day the customer went live. Amount stays blank, as on the onboarding
 * deal: the dashboard uses the won deal's.
 */
export function csProperties(o: { name: string; ownerId: number; stageId: string; liveSince: string }): Record<string, string> {
  return { dealname: o.name, pipeline: CS_PIPELINE, dealstage: o.stageId, hubspot_owner_id: String(o.ownerId), cs_live_since: o.liveSince };
}

/** What's wrong with the form, or null. `today` is Pacific "YYYY-MM-DD". */
export function csStartProblem(o: { onboardingId: number; ownerId: number; name: string; liveSince: string }, activeOwnerIds: Set<number>, today: string): string | null {
  if (!Number.isSafeInteger(o.onboardingId) || o.onboardingId <= 0) return "Unknown onboarding deal.";
  if (!activeOwnerIds.has(o.ownerId)) return "Choose who owns the customer.";
  if (!o.name.trim()) return "Give the CS deal a name.";
  if (o.name.length > NAME_MAX) return `Keep the name under ${NAME_MAX} characters.`;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(o.liveSince);
  const valid = m && !Number.isNaN(Date.UTC(+m[1], +m[2] - 1, +m[3])) && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toISOString().slice(0, 10) === o.liveSince;
  if (!valid) return "Pick the date the customer went live.";
  if (o.liveSince > today) return "Live since can't be in the future.";
  return null;
}
