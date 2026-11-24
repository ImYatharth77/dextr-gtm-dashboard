// The monthly forecast from the Dextr GTM Status sheet, as plain functions.
// No database or clock access: every input is passed in, so the results can
// be checked against the sheet exactly (see engine.test.ts).
//
// Dates are Pacific calendar dates as "YYYY-MM-DD"; months are "YYYY-MM".
// Targets come from the sales plan (lib/targets/plan.ts).

import { companyTarget, EMPTY_PLAN, lineTarget, sellerTarget, type SalesPlan } from "@/lib/targets/plan";

export type StageKey =
  | "qualified_opp"
  | "demo_scheduled"
  | "demo_held"
  | "negotiations"
  | "contract_sent"
  | "closed_won"
  | "closed_lost";

export const OPEN_STAGES: StageKey[] = ["qualified_opp", "demo_scheduled", "demo_held", "negotiations", "contract_sent"];
/** Every stage in pipeline order, for stage pickers and sorting. */
export const ALL_STAGES: StageKey[] = [...OPEN_STAGES, "closed_won", "closed_lost"];
export const LATE_STAGES: StageKey[] = ["demo_held", "negotiations", "contract_sent"];
/**
 * Stages that count in Expected and Ceiling (Yatharth, Oct 16). Qualified Opp
 * deals add nothing to either, so Ceiling is never below Expected.
 */
export const FORECAST_STAGES: StageKey[] = ["demo_scheduled", "demo_held", "negotiations", "contract_sent"];

export const STAGE_LABELS: Record<StageKey, string> = {
  qualified_opp: "Qualified Opp",
  demo_scheduled: "Demo Scheduled",
  demo_held: "Demo Held",
  negotiations: "Negotiations",
  contract_sent: "Contract Sent",
  closed_won: "Closed Won",
  closed_lost: "Closed Lost",
};

// HubSpot's stage IDs for the Sales Pipeline. IDs don't change when a stage
// is renamed, so this survives label edits in HubSpot.
export const HUBSPOT_STAGE_KEYS: Record<string, StageKey> = {
  "4231457510": "qualified_opp",
  appointmentscheduled: "demo_scheduled",
  qualifiedtobuy: "demo_held",
  presentationscheduled: "negotiations",
  contractsent: "contract_sent",
  closedwon: "closed_won",
  closedlost: "closed_lost",
};

export type TimingStatus =
  | "closed"
  | "pushed_inactive"
  | "early_qualified_opp"
  | "early_demo_scheduled"
  | "past_pace"
  | "stalled"
  | "on_pace"
  | "first_week_next_month"
  | "later_next_month";

export const TIMING_LABELS: Record<TimingStatus, string> = {
  closed: "Closed",
  pushed_inactive: "Pushed / inactive",
  early_qualified_opp: "Early: Qualified Opp",
  early_demo_scheduled: "Early: Demo Scheduled",
  past_pace: "Past pace",
  stalled: "Stalled",
  on_pace: "On pace",
  first_week_next_month: "First week next month",
  later_next_month: "Later next month",
};

export type ForecastSettings = {
  stages: Record<"qualified_opp" | "demo_scheduled" | "demo_held" | "negotiations" | "contract_sent", { probability: number; typicalDays?: number }>;
  timing: Record<Exclude<TimingStatus, "closed">, number>;
  /** Monthly fee assumed for a deal with no Amount (0 reproduces the sheet). */
  missingAmountMonthly: number;
};

export const DEFAULT_FORECAST_SETTINGS: ForecastSettings = {
  stages: {
    qualified_opp: { probability: 0.1 },
    demo_scheduled: { probability: 0.2 },
    demo_held: { probability: 0.4, typicalDays: 30 },
    negotiations: { probability: 0.6, typicalDays: 12 },
    contract_sent: { probability: 0.9, typicalDays: 10 },
  },
  timing: {
    on_pace: 1,
    first_week_next_month: 0.5,
    later_next_month: 0,
    past_pace: 0.5,
    stalled: 0.25,
    pushed_inactive: 0,
    early_qualified_opp: 0.1,
    early_demo_scheduled: 0.25,
  },
  missingAmountMonthly: 300,
};

export type ForecastDeal = {
  id: number;
  name: string;
  ownerId: number | null;
  stage: StageKey;
  /** HubSpot Amount: the monthly fee. Null when blank. */
  amountMonthly: number | null;
  /** Pacific date the deal last entered its current stage. */
  enteredStageOn: string | null;
  /** Pacific date the deal last entered Closed Won. */
  closedOn: string | null;
  /** Marked Pushed / inactive by hand. */
  pushed: boolean;
};

export type DealForecast = ForecastDeal & {
  acv: number;
  noAmount: boolean;
  daysInStage: number | null;
  timing: TimingStatus;
  chance: number;
  probability: number;
  expected: number;
  ceiling: number;
};

// ---------- calendar helpers on "YYYY-MM-DD" strings ----------

function dayNumber(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`Expected YYYY-MM-DD, got ${date}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000;
}

export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

export function lastDayOfMonth(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) throw new Error(`Expected YYYY-MM, got ${month}`);
  const last = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0));
  return last.toISOString().slice(0, 10);
}

function inMonth(date: string | null, month: string): boolean {
  return date !== null && date.slice(0, 7) === month;
}

// ---------- one deal ----------

/**
 * A deal's timing status, chance of landing this month, Expected and
 * Ceiling, following the sheet's rules in order, except that only
 * FORECAST_STAGES count (the sheet also counted Qualified Opp in Expected and
 * left Demo Scheduled out of Ceiling).
 */
export function forecastDeal(
  deal: ForecastDeal,
  ctx: { asOf: string; month: string },
  settings: ForecastSettings = DEFAULT_FORECAST_SETTINGS,
): DealForecast {
  if (deal.stage === "closed_lost") throw new Error(`Closed Lost deals aren't forecast (deal ${deal.id}).`);

  const noAmount = deal.amountMonthly === null;
  const acv = (deal.amountMonthly ?? settings.missingAmountMonthly) * 12;
  const daysInStage = deal.enteredStageOn ? daysBetween(deal.enteredStageOn, ctx.asOf) : null;

  if (deal.stage === "closed_won") {
    const expected = inMonth(deal.closedOn, ctx.month) ? acv : 0;
    return { ...deal, acv, noAmount, daysInStage, timing: "closed", chance: 1, probability: 1, expected, ceiling: expected };
  }

  const stageSettings = settings.stages[deal.stage];
  const counted = FORECAST_STAGES.includes(deal.stage);
  const probability = counted ? stageSettings.probability : 0;
  const timing = timingStatus(deal, daysInStage, ctx.month, stageSettings.typicalDays);
  const chance = settings.timing[timing as Exclude<TimingStatus, "closed">];
  const expected = acv * chance * probability;
  const ceiling = counted && timing !== "pushed_inactive" ? acv : 0;

  return { ...deal, acv, noAmount, daysInStage, timing, chance, probability, expected, ceiling };
}

function timingStatus(deal: ForecastDeal, daysInStage: number | null, month: string, typicalDays: number | undefined): TimingStatus {
  if (deal.pushed) return "pushed_inactive";
  if (deal.stage === "qualified_opp") return "early_qualified_opp";
  if (deal.stage === "demo_scheduled") return "early_demo_scheduled";
  if (deal.enteredStageOn === null || daysInStage === null) return "past_pace";
  if (typicalDays === undefined) throw new Error(`No typical days set for ${deal.stage}.`);
  if (daysInStage > 2 * typicalDays) return "stalled";
  if (daysInStage > typicalDays) return "past_pace";
  const dueIn = daysBetween(lastDayOfMonth(month), deal.enteredStageOn) + typicalDays; // days after month end
  if (dueIn <= 0) return "on_pace";
  if (dueIn <= 7) return "first_week_next_month";
  return "later_next_month";
}

// ---------- ramp targets ----------

/** Ramp month (1, 2, …) in `month` for someone whose ramp starts `rampStartMonth`, or null before it. */
export function rampMonth(rampStartMonth: string | null, month: string): number | null {
  if (!rampStartMonth) return null;
  const [sy, sm] = rampStartMonth.slice(0, 7).split("-").map(Number);
  const [y, m] = month.split("-").map(Number);
  const n = (y - sy) * 12 + (m - sm) + 1;
  return n >= 1 ? n : null;
}

// Onboarding and Customer Success people own deals in their own pipelines;
// like "excluded", they're on no sales leaderboard and have no target.
// "removed" is the same, and also hidden from Settings → Team.
export type Role = "rep" | "enterprise" | "leadership" | "onboarding" | "cs" | "excluded" | "removed";


// ---------- rollups ----------

export type Member = { ownerId: number; name: string; role: Role; rampStartMonth: string | null };

export type Totals = { closed: number; expected: number; ceiling: number; deals: number };

export type MemberForecast = Totals & {
  ownerId: number;
  name: string;
  role: Role;
  rampMonth: number | null;
  target: number | null;
};

/** A line of the sales plan this month: a seller, a shared channel, or an unhired seat. */
export type LineForecast = Totals & { key: string; name: string; ownerIds: number[]; target: number; avgArr: number | null; demoToClose: number | null };

export type StageRollup = { stage: StageKey; deals: number; pipelineAcv: number; weighted: number; expected: number; ceiling: number };

export type ForecastSummary = {
  month: string;
  asOf: string;
  deals: DealForecast[];
  members: MemberForecast[];
  leadership: Totals;
  /** Deals owned by excluded or unknown owners. Counted in the company total. */
  other: Totals;
  company: Totals & { target: number };
  /** Each line of the sales plan with a target this month, its owners' deals added up. */
  lines: LineForecast[];
  byStage: StageRollup[];
  /** Weighted open pipeline divided by what's still needed to hit target. Null once target is met. */
  coverage: number | null;
};

const zero = (): Totals => ({ closed: 0, expected: 0, ceiling: 0, deals: 0 });

function add(t: Totals, d: DealForecast) {
  t.deals += 1;
  t.expected += d.expected;
  t.ceiling += d.ceiling;
  if (d.timing === "closed") t.closed += d.expected;
}

/**
 * The whole month's forecast: each deal, each person against their ramp
 * target, leadership, and the company. Closed Lost deals are skipped.
 */
export function forecastMonth(
  deals: ForecastDeal[],
  members: Member[],
  ctx: { asOf: string; month: string },
  settings: ForecastSettings = DEFAULT_FORECAST_SETTINGS,
  plan: SalesPlan = EMPTY_PLAN,
): ForecastSummary {
  const results = deals.filter((d) => d.stage !== "closed_lost").map((d) => forecastDeal(d, ctx, settings));
  const memberById = new Map(members.map((m) => [m.ownerId, m]));

  const perMember = new Map<number, MemberForecast>();
  for (const m of members) {
    if (m.role !== "rep" && m.role !== "enterprise") continue;
    const ramp = rampMonth(m.rampStartMonth, ctx.month);
    perMember.set(m.ownerId, { ownerId: m.ownerId, name: m.name, role: m.role, rampMonth: ramp, target: sellerTarget(plan, m.ownerId, ctx.month), ...zero() });
  }
  const leadership = zero();
  const other = zero();
  const company = { ...zero(), target: 0 };

  for (const d of results) {
    const member = d.ownerId === null ? undefined : memberById.get(d.ownerId);
    const bucket = member && perMember.get(member.ownerId);
    if (bucket) add(bucket, d);
    else if (member?.role === "leadership") add(leadership, d);
    else add(other, d);
    add(company, d);
  }
  const memberRows = [...perMember.values()];
  // The plan's lines: unhired seats and shared channels count toward the company target too.
  company.target = companyTarget(plan, ctx.month);
  const lines: LineForecast[] = plan.lines
    .filter((l) => lineTarget(l, ctx.month) !== null)
    .map((l) => {
      const t: LineForecast = { key: l.key, name: l.name, ownerIds: l.ownerIds, target: lineTarget(l, ctx.month)!, avgArr: l.avgArr, demoToClose: l.demoToClose, ...zero() };
      for (const d of results) if (d.ownerId !== null && l.ownerIds.includes(d.ownerId)) add(t, d);
      return t;
    });

  const byStage: StageRollup[] = OPEN_STAGES.map((stage) => {
    const ds = results.filter((d) => d.stage === stage);
    return {
      stage,
      deals: ds.length,
      pipelineAcv: sum(ds, (d) => d.acv),
      weighted: sum(ds, (d) => d.acv * d.probability),
      expected: sum(ds, (d) => d.expected),
      ceiling: sum(ds, (d) => d.ceiling),
    };
  });
  const weighted = sum(byStage, (s) => s.weighted);
  const stillNeeded = company.target - company.closed;

  return {
    month: ctx.month,
    asOf: ctx.asOf,
    deals: results,
    members: memberRows,
    leadership,
    other,
    company,
    lines,
    byStage,
    coverage: stillNeeded > 0 ? weighted / stillNeeded : null,
  };
}

function sum<T>(items: T[], f: (t: T) => number): number {
  return items.reduce((s, t) => s + f(t), 0);
}
