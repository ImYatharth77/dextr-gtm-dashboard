// The Delivery tab's projects, built from already-loaded data. Pure, so every
// rule is unit-tested (build.test.ts); lib/delivery/load.ts does the reading.
//
// A project is an onboarding deal in HubSpot's Onboarding Pipeline. It's
// linked to the won sales deal it came from: directly (a deal-to-deal link in
// HubSpot), or else through a company they share.

import { daysBetween } from "@/lib/forecast/engine";
import { pacificDateKey, pacificDaysBetween } from "@/lib/time/pacific";

/** No call, email or meeting for longer than this and a project is flagged quiet. */
export const QUIET_DAYS = 7;

export type Warning = "no_delivery_owner" | "past_target" | "off_track" | "quiet" | "no_sales_deal";

export const WARNING_LABELS: Record<Warning, string> = {
  no_delivery_owner: "No delivery owner",
  past_target: "Past target date",
  off_track: "Off track",
  quiet: `Quiet for over ${QUIET_DAYS} days`,
  no_sales_deal: "Not linked to a sales deal",
};

// Worst first, for ordering a project's warnings and the attention list.
const WARNING_ORDER: Warning[] = ["past_target", "off_track", "no_delivery_owner", "quiet", "no_sales_deal"];

export type Stage = { id: string; label: string; order: number; closed: boolean };

export type ProjectInput = {
  id: number;
  name: string | null;
  stageId: string | null;
  deliveryOwnerId: number | null;
  amount: number | null;
  createdAt: string | null;
  startDate: string | null;
  targetDate: string | null;
  completedDate: string | null;
  health: string | null;
  latestUpdate: string | null;
};

export type SalesInput = { id: number; name: string | null; stageId: string | null; ownerId: number | null; amount: number | null };

export type Project = {
  id: number;
  name: string;
  stageId: string;
  stageLabel: string;
  stageOrder: number;
  /** In a closed stage (Handed to CS, Closed Lost). */
  done: boolean;
  deliveryOwnerId: number | null;
  deliveryOwner: string | null;
  salesDeal: { id: number; name: string; owner: string | null; wonAt: string | null } | null;
  /** From the onboarding deal's Amount, else the sales deal's. */
  acv: number | null;
  daysInStage: number | null;
  daysSinceWon: number | null;
  lastTouchAt: string | null;
  daysSinceTouch: number | null;
  nextTaskAt: string | null;
  startDate: string | null;
  targetDate: string | null;
  /** Negative when the target date has passed. */
  daysToTarget: number | null;
  completedDate: string | null;
  health: string | null;
  latestUpdate: string | null;
  warnings: Warning[];
};

/** A won sales deal with no onboarding deal yet. */
export type Waiting = { id: number; name: string; owner: string | null; wonAt: string | null; daysSinceWon: number | null; acv: number | null };

export type BuildInput = {
  projects: ProjectInput[];
  stages: Stage[];
  /** Stage history for onboarding and sales deals. */
  history: { deal_id: number; stage_id: string; entered_at: string }[];
  /** Last touch and next task per deal (the database's deal_activity_summary). */
  summary: { deal_id: number; last_touch_at: string | null; next_task_at: string | null }[];
  /** Deal-to-deal and deal-to-company links. */
  links: { from_id: number; to_type: string; to_id: number }[];
  sales: SalesInput[];
  names: Map<number, string>;
  now: Date;
};

const WON = "closedwon";

/** Every project, plus the won sales deals still waiting for one. */
export function buildDelivery(input: BuildInput): { projects: Project[]; waiting: Waiting[] } {
  const { now, names } = input;
  const today = pacificDateKey(now);
  const stageById = new Map(input.stages.map((s) => [s.id, s]));
  const salesById = new Map(input.sales.map((s) => [s.id, s]));
  const summaryById = new Map(input.summary.map((s) => [s.deal_id, s]));
  const histById = new Map<number, { stage_id: string; entered_at: string }[]>();
  for (const h of input.history) (histById.get(h.deal_id) ?? histById.set(h.deal_id, []).get(h.deal_id)!).push(h);
  for (const list of histById.values()) list.sort((a, b) => Date.parse(a.entered_at) - Date.parse(b.entered_at));
  const lastEntry = (id: number, stageId: string) => [...(histById.get(id) ?? [])].reverse().find((h) => h.stage_id === stageId)?.entered_at ?? null;

  const dealLinks = new Map<number, number[]>();
  const companies = new Map<number, number[]>();
  for (const l of input.links) {
    const into = l.to_type === "deal" ? dealLinks : l.to_type === "company" ? companies : null;
    if (into) (into.get(l.from_id) ?? into.set(l.from_id, []).get(l.from_id)!).push(l.to_id);
  }
  const won = input.sales.filter((s) => s.stageId === WON);
  // The sales deal a project came from: a linked won deal, else any linked
  // sales deal, else a won deal sharing its company (the most recently won).
  function salesFor(p: ProjectInput): SalesInput | null {
    const linked = (dealLinks.get(p.id) ?? []).map((id) => salesById.get(id)).filter((s): s is SalesInput => !!s);
    const direct = linked.find((s) => s.stageId === WON) ?? linked[0];
    if (direct) return direct;
    const mine = new Set(companies.get(p.id) ?? []);
    if (!mine.size) return null;
    const shared = won.filter((s) => (companies.get(s.id) ?? []).some((c) => mine.has(c)));
    return shared.sort((a, b) => Date.parse(lastEntry(b.id, WON) ?? "") - Date.parse(lastEntry(a.id, WON) ?? ""))[0] ?? null;
  }

  const projects: Project[] = [];
  const claimed = new Set<number>();
  for (const p of input.projects) {
    const stage = p.stageId ? stageById.get(p.stageId) : undefined;
    if (!stage) continue; // a stage this pipeline no longer has
    const sale = salesFor(p);
    if (sale) claimed.add(sale.id);
    const wonAt = sale ? lastEntry(sale.id, WON) : null;
    const entered = lastEntry(p.id, stage.id);
    const s = summaryById.get(p.id);
    const lastTouchAt = s?.last_touch_at ?? null;
    const daysSinceTouch = lastTouchAt ? pacificDaysBetween(lastTouchAt, now) : null;
    const daysToTarget = p.targetDate ? daysBetween(today, p.targetDate) : null;

    const warnings: Warning[] = [];
    if (!stage.closed) {
      if (p.targetDate && p.targetDate < today) warnings.push("past_target");
      if (p.health?.toLowerCase() === "off track") warnings.push("off_track");
      if (p.deliveryOwnerId === null) warnings.push("no_delivery_owner");
      if (daysSinceTouch === null || daysSinceTouch > QUIET_DAYS) warnings.push("quiet");
      if (!sale) warnings.push("no_sales_deal");
    }
    warnings.sort((a, b) => WARNING_ORDER.indexOf(a) - WARNING_ORDER.indexOf(b));

    projects.push({
      id: p.id,
      name: p.name ?? `Deal ${p.id}`,
      stageId: stage.id,
      stageLabel: stage.label,
      stageOrder: stage.order,
      done: stage.closed,
      deliveryOwnerId: p.deliveryOwnerId,
      deliveryOwner: p.deliveryOwnerId !== null ? (names.get(p.deliveryOwnerId) ?? `Owner ${p.deliveryOwnerId}`) : null,
      salesDeal: sale ? { id: sale.id, name: sale.name ?? `Deal ${sale.id}`, owner: sale.ownerId !== null ? (names.get(sale.ownerId) ?? null) : null, wonAt } : null,
      acv: (p.amount ?? sale?.amount ?? null) !== null ? (p.amount ?? sale!.amount!) * 12 : null,
      daysInStage: entered ? pacificDaysBetween(entered, now) : null,
      daysSinceWon: wonAt ? pacificDaysBetween(wonAt, now) : null,
      lastTouchAt,
      daysSinceTouch,
      nextTaskAt: s?.next_task_at ?? null,
      startDate: p.startDate,
      targetDate: p.targetDate,
      daysToTarget,
      completedDate: p.completedDate,
      health: p.health,
      latestUpdate: p.latestUpdate,
      warnings,
    });
  }

  const waiting: Waiting[] = won
    .filter((s) => !claimed.has(s.id))
    .map((s) => {
      const wonAt = lastEntry(s.id, WON);
      return { id: s.id, name: s.name ?? `Deal ${s.id}`, owner: s.ownerId !== null ? (names.get(s.ownerId) ?? null) : null, wonAt, daysSinceWon: wonAt ? pacificDaysBetween(wonAt, now) : null, acv: s.amount !== null ? s.amount * 12 : null };
    })
    .sort((a, b) => (b.daysSinceWon ?? -1) - (a.daysSinceWon ?? -1) || a.name.localeCompare(b.name));

  return { projects: sortProjects(projects), waiting };
}

/** Worst warning first, then longest in its stage, then name. */
export function sortProjects(projects: Project[]): Project[] {
  const worst = (p: Project) => (p.warnings.length ? WARNING_ORDER.indexOf(p.warnings[0]) : WARNING_ORDER.length);
  return [...projects].sort((a, b) => worst(a) - worst(b) || (b.daysInStage ?? -1) - (a.daysInStage ?? -1) || a.name.localeCompare(b.name));
}

export type DeliverySummary = {
  /** Open stages in pipeline order, each with how many projects are in it. */
  byStage: { id: string; label: string; count: number }[];
  open: number;
  needsAttention: number;
  waiting: number;
  /** Average whole days from the sales deal's win to first reaching Go-live, over projects that got there. */
  avgDaysToGoLive: number | null;
};

/** Home's line about delivery. goLiveStageId is the stage that counts as live. */
export function summarize(projects: Project[], waiting: Waiting[], stages: Stage[], history: BuildInput["history"], goLiveStageId: string): DeliverySummary {
  const open = projects.filter((p) => !p.done);
  const live = new Map<number, string>();
  for (const h of [...history].sort((a, b) => Date.parse(a.entered_at) - Date.parse(b.entered_at))) if (h.stage_id === goLiveStageId && !live.has(h.deal_id)) live.set(h.deal_id, h.entered_at);
  const spans = projects.filter((p) => p.salesDeal?.wonAt && live.has(p.id)).map((p) => pacificDaysBetween(p.salesDeal!.wonAt!, live.get(p.id)!));
  return {
    byStage: stages.filter((s) => !s.closed).sort((a, b) => a.order - b.order).map((s) => ({ id: s.id, label: s.label, count: open.filter((p) => p.stageId === s.id).length })),
    open: open.length,
    needsAttention: open.filter((p) => p.warnings.length).length,
    waiting: waiting.length,
    avgDaysToGoLive: spans.length ? Math.round(spans.reduce((a, n) => a + n, 0) / spans.length) : null,
  };
}
