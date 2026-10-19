import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import { readDeals, readOverrides, readStageHistory, readTeam } from "@/lib/data/base";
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
// runs the forecast. Takes the Supabase client as an argument so pages use
// the logged-in user's client (row-level security applies). The reads are
// shared per request (lib/data/base.ts), and so are these results.

export const loadSettings = cache(async (db: SupabaseClient): Promise<ForecastSettings> => {
  const { data, error } = await db.from("app_settings").select("value").eq("key", "forecast").maybeSingle();
  if (error) throw new Error(`Couldn't read forecast settings: ${error.message}`);
  const saved = (data?.value ?? {}) as Partial<ForecastSettings>;
  return {
    stages: { ...DEFAULT_FORECAST_SETTINGS.stages, ...saved.stages },
    timing: { ...DEFAULT_FORECAST_SETTINGS.timing, ...saved.timing },
    rampTargets: { ...DEFAULT_FORECAST_SETTINGS.rampTargets, ...saved.rampTargets },
    missingAmountMonthly: saved.missingAmountMonthly ?? DEFAULT_FORECAST_SETTINGS.missingAmountMonthly,
  };
});

export const loadMembers = cache(async (db: SupabaseClient): Promise<(Member & { displayName: string; email: string | null })[]> => {
  const rows = await readTeam(db);
  return rows.map((r) => ({
    ownerId: r.hubspot_owner_id,
    name: r.full_name,
    displayName: r.display_name,
    email: r.email,
    role: r.role,
    rampStartMonth: r.ramp_start_month,
  }));
});

/** Every live deal in the Sales Pipeline, as forecast inputs. */
export const loadForecastDeals = cache(async (db: SupabaseClient): Promise<ForecastDeal[]> => {
  const [deals, history, overrides] = await Promise.all([readDeals(db), readStageHistory(db), readOverrides(db)]);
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
};

/** The forecast plus the names a screen needs to show it. */
export const loadForecastView = cache(async (db: SupabaseClient, now: Date = new Date()): Promise<ForecastView> => {
  const [deals, members, settings, overrideRows] = await Promise.all([loadForecastDeals(db), loadMembers(db), loadSettings(db), readOverrides(db)]);
  return {
    forecast: forecastMonth(deals, members, { asOf: pacificDateKey(now), month: pacificMonthKey(now) }, settings),
    owners: new Map(members.map((m) => [m.ownerId, { name: m.name, displayName: m.displayName, role: m.role }])),
    overrides: new Map(overrideRows.map((o) => [o.deal_id, { setByName: o.set_by_name, setAt: o.set_at }])),
    settings,
  };
});
