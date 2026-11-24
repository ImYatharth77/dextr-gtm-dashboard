import { cache } from "react";
import { requireSection } from "@/lib/auth";
import { EXPANSION, readDeals, readOverrides, readStageHistory, readTeam, requireMember } from "@/lib/data/base";
import { cachedSetting } from "@/lib/data/cached";
import { EMPTY_PLAN, type SalesPlan } from "@/lib/targets/plan";
import { pacificDateKey, pacificMonthKey } from "@/lib/time/pacific";
import {
  DEFAULT_FORECAST_SETTINGS,
  HUBSPOT_STAGE_KEYS,
  forecastMonth,
  type ForecastDeal,
  type ForecastSettings,
  type ForecastSummary,
  type Member,
  type Role,
} from "./engine";

// Reads the synced HubSpot data, the roster, overrides and settings, and
// runs the forecast. The reads come from the shared cache and are checked
// against the visitor's login (lib/data/base.ts); results are shared per request.

export const loadSettings = cache(async (): Promise<ForecastSettings> => {
  await requireMember();
  const saved = ((await cachedSetting("forecast")) ?? {}) as Partial<ForecastSettings>;
  return {
    stages: { ...DEFAULT_FORECAST_SETTINGS.stages, ...saved.stages },
    timing: { ...DEFAULT_FORECAST_SETTINGS.timing, ...saved.timing },
    missingAmountMonthly: saved.missingAmountMonthly ?? DEFAULT_FORECAST_SETTINGS.missingAmountMonthly,
  };
});

/** The sales plan from the financial model (Settings → Targets): each seller's target per month. Empty until imported. */
export const loadPlan = cache(async (): Promise<SalesPlan> => {
  await requireMember();
  const saved = (await cachedSetting("sales_targets")) as Partial<SalesPlan> | null;
  return { ...EMPTY_PLAN, ...saved, lines: Array.isArray(saved?.lines) ? saved.lines : [] };
});

export const loadMembers = cache(async (): Promise<(Member & { displayName: string; email: string | null; emailCheck: boolean })[]> => {
  const rows = await readTeam();
  return rows.map((r) => ({
    ownerId: r.hubspot_owner_id,
    name: r.full_name,
    displayName: r.display_name,
    email: r.email,
    role: r.role,
    rampStartMonth: r.ramp_start_month,
    emailCheck: r.email_check !== false,
  }));
});

/** Every live deal in the Sales Pipeline, as forecast inputs. */
export const loadForecastDeals = cache(async (): Promise<ForecastDeal[]> => {
  await requireSection("sales", "company");
  const [deals, history, overrides] = await Promise.all([readDeals(), readStageHistory(), readOverrides()]);
  const pushed = new Set(overrides.map((o) => o.deal_id));

  // Latest entry into each stage, per deal.
  const lastEntry = new Map<string, string>();
  for (const h of history) {
    const key = `${h.deal_id}:${h.stage_id}`;
    const prev = lastEntry.get(key);
    if (!prev || h.entered_at > prev) lastEntry.set(key, h.entered_at);
  }

  const out: ForecastDeal[] = [];
  for (const d of deals) {
    const stage = d.stage_id ? HUBSPOT_STAGE_KEYS[d.stage_id] : undefined;
    if (!stage) continue; // a stage outside the Sales Pipeline
    if (d.deal_type === EXPANSION) continue; // upsells count on Home, not in the forecast or targets
    const entered = lastEntry.get(`${d.id}:${d.stage_id}`);
    const closed = lastEntry.get(`${d.id}:closedwon`);
    out.push({
      id: d.id,
      name: d.name ?? `Deal ${d.id}`,
      ownerId: d.owner_id,
      stage,
      amountMonthly: d.amount,
      enteredStageOn: entered ? pacificDateKey(entered) : null,
      closedOn: closed ? pacificDateKey(closed) : null,
      pushed: pushed.has(d.id),
    });
  }
  return out;
});

export type OverrideInfo = { setByName: string | null; setAt: string };

export type ForecastView = {
  forecast: ForecastSummary;
  /** HubSpot owner ID to name and role, for labelling deals. */
  owners: Map<number, { name: string; displayName: string; role: Role }>;
  /** Who marked each Pushed / inactive deal, and when. */
  overrides: Map<number, OverrideInfo>;
  settings: ForecastSettings;
  plan: SalesPlan;
};

/** The forecast plus the names a screen needs to show it. */
export const loadForecastView = cache(async (now: Date = new Date()): Promise<ForecastView> => {
  await requireSection("sales", "company");
  const [deals, members, settings, overrideRows, plan] = await Promise.all([loadForecastDeals(), loadMembers(), loadSettings(), readOverrides(), loadPlan()]);
  return {
    forecast: forecastMonth(deals, members, { asOf: pacificDateKey(now), month: pacificMonthKey(now) }, settings, plan),
    owners: new Map(members.map((m) => [m.ownerId, { name: m.name, displayName: m.displayName, role: m.role }])),
    overrides: new Map(overrideRows.map((o) => [o.deal_id, { setByName: o.set_by_name, setAt: o.set_at }])),
    settings,
    plan,
  };
});
