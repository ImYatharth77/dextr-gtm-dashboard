import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import type { Role } from "@/lib/forecast/engine";
import { readAll } from "@/lib/read-all";

// The tables most screens need, each read once per request. React's cache()
// keys on the client, and createClient() returns one client per request, so
// Home, Activity and the forecast all share these reads.

/** The data, or a clear error. A failed read must never look like "no rows". */
export function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`Couldn't read ${what}: ${res.error.message}`);
  return res.data as T;
}

export type DealRow = {
  id: number;
  name: string | null;
  stage_id: string | null;
  owner_id: number | null;
  amount: number | null;
  created_at: string | null;
  next_step: string | null;
  next_step_date: string | null;
  next_activity_at: string | null;
  next_meeting_at: string | null;
};
export type HistoryRow = { deal_id: number; stage_id: string; entered_at: string };
export type OverrideRow = { deal_id: number; set_by_name: string | null; set_at: string };
export type TeamRow = { hubspot_owner_id: number; full_name: string; display_name: string; email: string | null; role: Role; ramp_start_month: string | null };
export type HubSpotOwnerRow = { id: number; email: string | null; first_name: string | null; last_name: string | null; user_id: number | null };

/** Every live (not deleted) deal. */
export const readDeals = cache((db: SupabaseClient) =>
  readAll<DealRow>(db, "hubspot_deals", "id, name, stage_id, owner_id, amount, created_at, next_step, next_step_date, next_activity_at, next_meeting_at", ["id"], [["archived", false]]),
);

/** Every stage change, oldest first within each deal. */
export const readStageHistory = cache((db: SupabaseClient) =>
  readAll<HistoryRow>(db, "hubspot_deal_stage_history", "deal_id, stage_id, entered_at", ["deal_id", "entered_at", "stage_id"]),
);

/** Deals marked Pushed / inactive, with who marked them. */
export const readOverrides = cache((db: SupabaseClient) => readAll<OverrideRow>(db, "deal_overrides", "deal_id, set_by_name, set_at", ["deal_id"]));

/** The team roster from Settings. */
export const readTeam = cache((db: SupabaseClient) =>
  readAll<TeamRow>(db, "team_members", "hubspot_owner_id, full_name, display_name, email, role, ramp_start_month", ["hubspot_owner_id"]),
);

/** Everyone who owns records in HubSpot. */
export const readHubSpotOwners = cache((db: SupabaseClient) => readAll<HubSpotOwnerRow>(db, "hubspot_owners", "id, email, first_name, last_name, user_id", ["id"]));
