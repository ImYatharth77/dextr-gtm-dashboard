import type { SupabaseClient } from "@supabase/supabase-js";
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
// the logged-in user's client (row-level security applies) and checks can
// use the admin client.

type DealRow = { id: number; name: string | null; owner_id: number | null; stage_id: string | null; amount: number | null };
type HistoryRow = { deal_id: number; stage_id: string; entered_at: string };

/**
 * Every row of a table, 1,000 at a time, optionally where `column = value`.
 * `orderBy` must identify rows uniquely, or pages can skip or repeat rows.
 */
async function all<T>(
  db: SupabaseClient,
  table: string,
  columns: string,
  orderBy: string[],
  where?: [column: string, value: unknown],
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from(table).select(columns);
    if (where) q = q.eq(where[0], where[1]);
    for (const col of orderBy) q = q.order(col);
    q = q.range(from, from + 999);
    const { data, error } = await q;
    if (error) throw new Error(`Couldn't read ${table}: ${error.message}`);
    out.push(...(data as T[]));
    if (!data || data.length < 1000) return out;
  }
}

export async function loadSettings(db: SupabaseClient): Promise<ForecastSettings> {
  const { data, error } = await db.from("app_settings").select("value").eq("key", "forecast").maybeSingle();
  if (error) throw new Error(`Couldn't read forecast settings: ${error.message}`);
  const saved = (data?.value ?? {}) as Partial<ForecastSettings>;
  return {
    stages: { ...DEFAULT_FORECAST_SETTINGS.stages, ...saved.stages },
    timing: { ...DEFAULT_FORECAST_SETTINGS.timing, ...saved.timing },
    rampTargets: { ...DEFAULT_FORECAST_SETTINGS.rampTargets, ...saved.rampTargets },
    missingAmountMonthly: saved.missingAmountMonthly ?? DEFAULT_FORECAST_SETTINGS.missingAmountMonthly,
  };
}

export async function loadMembers(db: SupabaseClient): Promise<(Member & { displayName: string; email: string | null })[]> {
  const rows = await all<{ hubspot_owner_id: number; full_name: string; display_name: string; email: string | null; role: Role; ramp_start_month: string | null }>(
    db,
    "team_members",
    "hubspot_owner_id, full_name, display_name, email, role, ramp_start_month",
    ["hubspot_owner_id"],
  );
  return rows.map((r) => ({
    ownerId: r.hubspot_owner_id,
    name: r.full_name,
    displayName: r.display_name,
    email: r.email,
    role: r.role,
    rampStartMonth: r.ramp_start_month,
  }));
}

/** Every live deal in the Sales Pipeline, as forecast inputs. */
export async function loadForecastDeals(db: SupabaseClient): Promise<ForecastDeal[]> {
  const [deals, history, overrides] = await Promise.all([
    all<DealRow>(db, "hubspot_deals", "id, name, owner_id, stage_id, amount", ["id"], ["archived", false]),
    all<HistoryRow>(db, "hubspot_deal_stage_history", "deal_id, stage_id, entered_at", ["deal_id", "entered_at", "stage_id"]),
    all<{ deal_id: number }>(db, "deal_overrides", "deal_id", ["deal_id"]),
  ]);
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
}

/** The forecast for the current Pacific month, as of today. */
export async function loadForecast(db: SupabaseClient, now: Date = new Date()): Promise<ForecastSummary> {
  const [deals, members, settings] = await Promise.all([loadForecastDeals(db), loadMembers(db), loadSettings(db)]);
  return forecastMonth(deals, members, { asOf: pacificDateKey(now), month: pacificMonthKey(now) }, settings);
}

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
export async function loadForecastView(db: SupabaseClient, now: Date = new Date()): Promise<ForecastView> {
  const [deals, members, settings, overrideRows] = await Promise.all([
    loadForecastDeals(db),
    loadMembers(db),
    loadSettings(db),
    all<{ deal_id: number; set_by_name: string | null; set_at: string }>(db, "deal_overrides", "deal_id, set_by_name, set_at", ["deal_id"]),
  ]);
  return {
    forecast: forecastMonth(deals, members, { asOf: pacificDateKey(now), month: pacificMonthKey(now) }, settings),
    owners: new Map(members.map((m) => [m.ownerId, { name: m.name, displayName: m.displayName, role: m.role }])),
    overrides: new Map(overrideRows.map((o) => [o.deal_id, { setByName: o.set_by_name, setAt: o.set_at }])),
    settings,
  };
}
