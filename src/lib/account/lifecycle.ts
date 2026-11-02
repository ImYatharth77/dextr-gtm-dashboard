// A customer's page: every deal on one company, across the three pipelines
// (Sales, then Onboarding, then CS), and one timeline covering them all.
// Pure, so it's unit-tested (lifecycle.test.ts); lib/customers/page.ts reads.

import type { TimelineItem } from "@/lib/activity/account";

export type DealKind = "sales" | "onboarding" | "cs";

export const KIND_LABELS: Record<DealKind, string> = { sales: "Sales", onboarding: "Onboarding", cs: "Customer Success" };
/** How a stage change names the deal that moved, when a timeline has several. */
export const KIND_DEAL_LABELS: Record<DealKind, string> = { sales: "sales deal", onboarding: "onboarding deal", cs: "CS deal" };

export type DealInput = {
  id: number;
  name: string | null;
  pipelineId: string | null;
  stageId: string | null;
  ownerId: number | null;
  deliveryOwnerId: number | null;
  closedById: number | null;
  amount: number | null;
  createdAt: string | null;
  targetDate: string | null;
  liveSince: string | null;
};

export type LifecycleDeal = {
  id: number;
  name: string;
  kind: DealKind;
  stageLabel: string;
  /** In a closed stage of its pipeline. */
  closed: boolean;
  /** Sales deals: in Closed Won. */
  won: boolean;
  owner: string | null;
  /** Onboarding deals: who delivers it. */
  deliveryOwner: string | null;
  /** Won sales deals: who closed it (HubSpot's Closed by), which may not be the owner. */
  closedBy: string | null;
  /** ACV: Amount (monthly) times 12, as everywhere else. */
  acv: number | null;
  /** Sales deals: when it last entered Closed Won. */
  wonAt: string | null;
  targetDate: string | null;
  liveSince: string | null;
  createdAt: string | null;
};

const WON = "closedwon";
const ORDER: DealKind[] = ["sales", "onboarding", "cs"];

/** The company's deals in lifecycle order, newest first within each pipeline. Deals in other pipelines are left out. */
export function lifecycleDeals(
  deals: DealInput[],
  pipelines: Record<string, DealKind>,
  stages: { id: string; label: string; is_closed: boolean }[],
  history: { deal_id: number; stage_id: string; entered_at: string }[],
  names: Map<number, string>,
): LifecycleDeal[] {
  const stageById = new Map(stages.map((s) => [s.id, s]));
  const name = (id: number | null) => (id !== null ? (names.get(id) ?? `Owner ${id}`) : null);
  const out: LifecycleDeal[] = [];
  for (const d of deals) {
    const kind = d.pipelineId ? pipelines[d.pipelineId] : undefined;
    if (!kind) continue;
    const stage = d.stageId ? stageById.get(d.stageId) : undefined;
    const won = kind === "sales" && d.stageId === WON;
    const wonAt = kind === "sales" ? (history.filter((h) => h.deal_id === d.id && h.stage_id === WON).map((h) => h.entered_at).sort().at(-1) ?? null) : null;
    out.push({
      id: d.id,
      name: d.name ?? `Deal ${d.id}`,
      kind,
      stageLabel: stage?.label ?? "Unknown stage",
      closed: stage?.is_closed ?? false,
      won,
      owner: name(d.ownerId),
      deliveryOwner: kind === "onboarding" ? name(d.deliveryOwnerId) : null,
      closedBy: won ? name(d.closedById) : null,
      acv: d.amount !== null ? d.amount * 12 : null,
      wonAt,
      targetDate: kind === "onboarding" ? d.targetDate : null,
      liveSince: kind === "cs" ? d.liveSince : null,
      createdAt: d.createdAt,
    });
  }
  return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || b.id - a.id);
}

/** Where the customer is now: the furthest pipeline they've reached, and that deal's stage. */
export function currentStatus(deals: LifecycleDeal[]): { kind: DealKind; stageLabel: string } | null {
  for (const kind of [...ORDER].reverse()) {
    const here = deals.filter((d) => d.kind === kind);
    const d = here.find((x) => !x.closed) ?? (kind === "sales" ? here.find((x) => x.won) : here[0]);
    if (d) return { kind, stageLabel: d.stageLabel };
  }
  return null;
}

/**
 * One timeline from every deal's activity and stage changes, newest first.
 * Activity on the shared company and contacts comes back for each deal: keep
 * one of each. Stage changes say which deal moved.
 */
export function mergeTimeline(parts: { deal: LifecycleDeal; activity: TimelineItem[]; stages: TimelineItem[] }[]): TimelineItem[] {
  const several = parts.length > 1;
  const seen = new Set<string>();
  const items: TimelineItem[] = [];
  for (const p of parts) {
    for (const a of p.activity) if (!seen.has(a.key) && seen.add(a.key)) items.push(a);
    const label = several && parts.filter((x) => x.deal.kind === p.deal.kind).length > 1 ? `${KIND_DEAL_LABELS[p.deal.kind]} ${p.deal.name}` : KIND_DEAL_LABELS[p.deal.kind];
    for (const s of p.stages) items.push({ ...s, key: `${p.deal.id}:${s.key}`, dealLabel: label });
  }
  return items.sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
}
