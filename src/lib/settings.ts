import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";

// Settings other than the forecast's (those live in lib/forecast).

export type FunnelBaselines = {
  attempted_to_connected: number;
  connected_to_qualified: number;
  qualified_to_demo: number;
  /** Booked demos that happen (Demo Scheduled to Demo Held). */
  demo_scheduled_to_held: number;
  demo_to_close: number;
};

export const DEFAULT_FUNNEL: FunnelBaselines = {
  attempted_to_connected: 0.75,
  connected_to_qualified: 0.1,
  qualified_to_demo: 0.4,
  // Not in the spec; a starting point to adjust in Settings.
  demo_scheduled_to_held: 0.7,
  demo_to_close: 0.33,
};

export const FUNNEL_LABELS: Record<keyof FunnelBaselines, string> = {
  attempted_to_connected: "Attempted to connected",
  connected_to_qualified: "Connected to qualified",
  qualified_to_demo: "Qualified to demo booked",
  demo_scheduled_to_held: "Demo booked to demo held",
  demo_to_close: "Demo held to closed",
};

export type RigorSettings = {
  /** Days since last touch at which a deal turns amber, then orange, then red. */
  touchWarningDays: [number, number, number];
  /** More than this many days in one stage is "stuck". */
  stuckDays: number;
  /** More than this many days after entering Demo Held without closing is "past due". */
  pastDueDaysAfterDemoHeld: number;
};

export const DEFAULT_RIGOR: RigorSettings = { touchWarningDays: [3, 7, 10], stuckDays: 7, pastDueDaysAfterDemoHeld: 30 };

async function read<T extends object>(db: SupabaseClient, key: string, fallback: T): Promise<T> {
  const { data, error } = await db.from("app_settings").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(`Couldn't read ${key} settings: ${error.message}`);
  return { ...fallback, ...((data?.value ?? {}) as Partial<T>) };
}

export const loadFunnelBaselines = cache((db: SupabaseClient) => read(db, "funnel_baselines", DEFAULT_FUNNEL));
export const loadRigorSettings = cache((db: SupabaseClient) => read(db, "rigor", DEFAULT_RIGOR));

/** Who last changed any setting, and when. */
export async function lastSettingsChange(db: SupabaseClient): Promise<{ at: string; by: string | null } | null> {
  const { data, error } = await db.from("app_settings").select("updated_at, updated_by").order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`Couldn't read when settings last changed: ${error.message}`);
  if (!data) return null;
  let by: string | null = null;
  if (data.updated_by) {
    const { data: p, error: pError } = await db.from("profiles").select("display_name, full_name, email").eq("id", data.updated_by).maybeSingle();
    if (pError) throw new Error(`Couldn't read who changed settings: ${pError.message}`);
    by = p ? p.display_name || p.full_name || p.email : null;
  }
  return { at: data.updated_at, by };
}
