// The Customers tab, built from already-loaded data. Pure, so every rule is
// unit-tested (build.test.ts); lib/customers/load.ts does the reading.
//
// A customer is a deal in HubSpot's CS Pipeline (Active, At risk, Churned),
// one per live customer. Customer Success works through a checklist of asks
// (review, testimonial, upsell), each a status and the date it was asked.
// A customer is linked to the onboarding deal it came from: directly (a
// deal-to-deal link in HubSpot), or else through a company they share.

import { pacificDateKey, pacificDaysBetween } from "@/lib/time/pacific";
import { daysBetween } from "@/lib/forecast/engine";

/** An ask still waiting for an answer this long after it was asked needs a follow-up. */
export const FOLLOW_UP_DAYS = 14;

export const ASKS = [
  { key: "review", label: "Review" },
  { key: "testimonial", label: "Testimonial" },
  { key: "upsell", label: "Upsell" },
] as const;

export type AskKey = (typeof ASKS)[number]["key"];

/** The HubSpot option values. Blank counts as Not yet. */
export const ASK_STATUSES = ["not_yet", "asked", "done", "declined"] as const;
export type AskStatus = (typeof ASK_STATUSES)[number];
export const ASK_STATUS_LABELS: Record<AskStatus, string> = { not_yet: "Not yet", asked: "Asked", done: "Done", declined: "Declined" };

export type Warning = "at_risk" | "no_owner" | "follow_up";

export const WARNING_LABELS: Record<Warning, string> = {
  at_risk: "At risk",
  no_owner: "No owner",
  follow_up: `Ask waiting over ${FOLLOW_UP_DAYS} days`,
};

// Worst first, for ordering a customer's warnings and the list.
const WARNING_ORDER: Warning[] = ["at_risk", "follow_up", "no_owner"];

export type Stage = { id: string; label: string; order: number; closed: boolean };

export type CustomerInput = {
  id: number;
  name: string | null;
  stageId: string | null;
  ownerId: number | null;
  liveSince: string | null;
  asks: Record<AskKey, { status: string | null; askedOn: string | null }>;
};

export type OnboardingInput = { id: number; name: string | null; stageId: string | null; deliveryOwnerId: number | null };

export type Ask = {
  key: AskKey;
  label: string;
  status: AskStatus;
  askedOn: string | null;
  /** Whole days since it was asked, on Pacific dates. */
  daysSinceAsked: number | null;
  /** Asked, no answer yet, and asked over FOLLOW_UP_DAYS ago. */
  overdue: boolean;
};

export type Customer = {
  id: number;
  name: string;
  stageId: string;
  stageLabel: string;
  stageOrder: number;
  /** In a closed stage (Churned). */
  churned: boolean;
  ownerId: number | null;
  owner: string | null;
  liveSince: string | null;
  /** The company the CS deal is linked to: its customer page. */
  companyId: number | null;
  onboardingDeal: { id: number; name: string } | null;
  asks: Ask[];
  warnings: Warning[];
};

/** An onboarding deal handed to CS with no CS deal yet. */
export type Waiting = { id: number; name: string; deliveryOwner: string | null; handedAt: string | null; daysSinceHanded: number | null };

export type BuildInput = {
  customers: CustomerInput[];
  stages: Stage[];
  /** The CS Pipeline's At risk stage. */
  atRiskStageId: string;
  onboarding: OnboardingInput[];
  /** The Onboarding Pipeline's Handed to CS stage. */
  handedStageId: string;
  /** Stage history for onboarding deals. */
  history: { deal_id: number; stage_id: string; entered_at: string }[];
  /** Deal-to-deal and deal-to-company links. */
  links: { from_id: number; to_type: string; to_id: number }[];
  names: Map<number, string>;
  now: Date;
};

const asStatus = (v: string | null): AskStatus => ASK_STATUSES.find((s) => s === v) ?? "not_yet";

/** Every customer, plus the onboarding deals handed to CS still waiting for a CS deal. */
export function buildCustomers(input: BuildInput): { customers: Customer[]; waiting: Waiting[] } {
  const { now, names } = input;
  const today = pacificDateKey(now);
  const stageById = new Map(input.stages.map((s) => [s.id, s]));
  const onboardingById = new Map(input.onboarding.map((o) => [o.id, o]));
  const dealLinks = new Map<number, number[]>();
  const companies = new Map<number, number[]>();
  for (const l of input.links) {
    const into = l.to_type === "deal" ? dealLinks : l.to_type === "company" ? companies : null;
    if (into) (into.get(l.from_id) ?? into.set(l.from_id, []).get(l.from_id)!).push(l.to_id);
  }
  const lastEntry = (id: number, stageId: string) =>
    input.history
      .filter((h) => h.deal_id === id && h.stage_id === stageId)
      .map((h) => h.entered_at)
      .sort()
      .at(-1) ?? null;

  // The onboarding deal a customer came from: a linked one, else one sharing
  // its company (the most recently handed to CS, else the highest id).
  function onboardingFor(c: CustomerInput): OnboardingInput | null {
    const linked = (dealLinks.get(c.id) ?? []).map((id) => onboardingById.get(id)).find((o) => !!o);
    if (linked) return linked;
    const mine = new Set(companies.get(c.id) ?? []);
    if (!mine.size) return null;
    const shared = input.onboarding.filter((o) => (companies.get(o.id) ?? []).some((co) => mine.has(co)));
    return shared.sort((a, b) => (lastEntry(b.id, input.handedStageId) ?? "").localeCompare(lastEntry(a.id, input.handedStageId) ?? "") || b.id - a.id)[0] ?? null;
  }

  const customers: Customer[] = [];
  const claimed = new Set<number>();
  for (const c of input.customers) {
    const stage = c.stageId ? stageById.get(c.stageId) : undefined;
    if (!stage) continue; // a stage this pipeline no longer has
    const onboarding = onboardingFor(c);
    if (onboarding) claimed.add(onboarding.id);
    const asks: Ask[] = ASKS.map(({ key, label }) => {
      const status = asStatus(c.asks[key].status);
      const askedOn = c.asks[key].askedOn;
      const daysSinceAsked = askedOn ? Math.max(0, daysBetween(askedOn, today)) : null;
      return { key, label, status, askedOn, daysSinceAsked, overdue: status === "asked" && daysSinceAsked !== null && daysSinceAsked > FOLLOW_UP_DAYS };
    });

    const warnings: Warning[] = [];
    if (!stage.closed) {
      if (stage.id === input.atRiskStageId) warnings.push("at_risk");
      if (asks.some((a) => a.overdue)) warnings.push("follow_up");
      if (c.ownerId === null) warnings.push("no_owner");
    }
    warnings.sort((a, b) => WARNING_ORDER.indexOf(a) - WARNING_ORDER.indexOf(b));

    customers.push({
      id: c.id,
      name: c.name ?? `Deal ${c.id}`,
      stageId: stage.id,
      stageLabel: stage.label,
      stageOrder: stage.order,
      churned: stage.closed,
      ownerId: c.ownerId,
      owner: c.ownerId !== null ? (names.get(c.ownerId) ?? `Owner ${c.ownerId}`) : null,
      liveSince: c.liveSince,
      companyId: companies.get(c.id)?.[0] ?? null,
      onboardingDeal: onboarding ? { id: onboarding.id, name: onboarding.name ?? `Deal ${onboarding.id}` } : null,
      asks,
      warnings,
    });
  }

  const waiting: Waiting[] = input.onboarding
    .filter((o) => o.stageId === input.handedStageId && !claimed.has(o.id))
    .map((o) => {
      const handedAt = lastEntry(o.id, input.handedStageId);
      return {
        id: o.id,
        name: o.name ?? `Deal ${o.id}`,
        deliveryOwner: o.deliveryOwnerId !== null ? (names.get(o.deliveryOwnerId) ?? null) : null,
        handedAt,
        daysSinceHanded: handedAt ? pacificDaysBetween(handedAt, now) : null,
      };
    })
    .sort((a, b) => (b.daysSinceHanded ?? -1) - (a.daysSinceHanded ?? -1) || a.name.localeCompare(b.name));

  return { customers: sortCustomers(customers), waiting };
}

/** Worst warning first, then churned last, then name. */
export function sortCustomers(customers: Customer[]): Customer[] {
  const worst = (c: Customer) => (c.warnings.length ? WARNING_ORDER.indexOf(c.warnings[0]) : WARNING_ORDER.length);
  return [...customers].sort((a, b) => worst(a) - worst(b) || Number(a.churned) - Number(b.churned) || a.name.localeCompare(b.name));
}

export type CustomersSummary = {
  /** Every stage in pipeline order, each with how many customers are in it. */
  byStage: { id: string; label: string; count: number }[];
  /** Customers not churned. */
  current: number;
  needsAttention: number;
  waiting: number;
  /** Per ask, how many current customers are at each status. */
  asks: { key: AskKey; label: string; counts: Record<AskStatus, number> }[];
};

/** Counts for the summary line and the assistant. */
export function summarize(customers: Customer[], waiting: Waiting[], stages: Stage[]): CustomersSummary {
  const current = customers.filter((c) => !c.churned);
  return {
    byStage: [...stages].sort((a, b) => a.order - b.order).map((s) => ({ id: s.id, label: s.label, count: customers.filter((c) => c.stageId === s.id).length })),
    current: current.length,
    needsAttention: current.filter((c) => c.warnings.length).length,
    waiting: waiting.length,
    asks: ASKS.map(({ key, label }) => {
      const counts = Object.fromEntries(ASK_STATUSES.map((s) => [s, 0])) as Record<AskStatus, number>;
      for (const c of current) counts[c.asks.find((a) => a.key === key)!.status]++;
      return { key, label, counts };
    }),
  };
}
