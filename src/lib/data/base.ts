import "server-only";
import { cache } from "react";
import { requireProfile } from "@/lib/auth";
import type { DoneRow, TaskRow } from "@/lib/customers/checklist";
import type { Role } from "@/lib/forecast/engine";
import { cachedRows, SETTINGS, SYNCED } from "./cached";

// The tables most screens need. Each comes from the shared 15-minute cache
// (lib/data/cached.ts) and is read at most once per request. The cache is
// read with the secret key, so every reader first checks that the visitor
// has a dashboard profile, the same rule the database applies to them.

/** Throws (or sends to /login) unless the visitor has a dashboard profile. Once per request. */
export const requireMember = cache(async (): Promise<void> => {
  await requireProfile();
});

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
  closed_lost_reason: string | null;
  /** HubSpot "Resurface after (days)", for Closed Lost deals. */
  resurface_after_days: number | null;
  /** HubSpot Deal type: "newbusiness", "existingbusiness" (an upsell to a live customer) or blank. */
  deal_type: string | null;
  deal_source: string | null;
};
export type HistoryRow = { deal_id: number; stage_id: string; entered_at: string };
export type ReconnectRow = { deal_id: number; lost_at: string; reconnected_by_name: string | null; reconnected_at: string };
export type OverrideRow = { deal_id: number; set_by_name: string | null; set_at: string };
export type TeamRow = { hubspot_owner_id: number; full_name: string; display_name: string; email: string | null; role: Role; ramp_start_month: string | null; email_check: boolean };
export type HubSpotOwnerRow = { id: number; email: string | null; first_name: string | null; last_name: string | null; user_id: number | null; active: boolean };

/** HubSpot's Deal type for an upsell to a live customer: expansion, not new sales. */
export const EXPANSION = "existingbusiness";

/** HubSpot's Sales Pipeline. Every sales number counts only its deals. */
export const SALES_PIPELINE = "default";
/** The Onboarding Pipeline: one deal per won sales deal, for Onboarding. */
export const ONBOARDING_PIPELINE = "2643252954";

/** Every live (not deleted) sales deal. Onboarding deals are read by readOnboardingDeals. */
export const readDeals = cache(async () => {
  await requireMember();
  return cachedRows<DealRow>(SYNCED, "hubspot_deals", "id, name, stage_id, owner_id, amount, created_at, next_step, next_step_date, next_activity_at, next_meeting_at, closed_lost_reason, resurface_after_days, deal_type, deal_source", ["id"], [["archived", false], ["pipeline_id", SALES_PIPELINE]]);
});

export type OnboardingDealRow = {
  id: number;
  name: string | null;
  stage_id: string | null;
  owner_id: number | null;
  delivery_owner_id: number | null;
  amount: number | null;
  created_at: string | null;
  start_date: string | null;
  target_date: string | null;
  completed_date: string | null;
  health: string | null;
  latest_update: string | null;
};

/** Every live onboarding deal. */
export const readOnboardingDeals = cache(async () => {
  await requireMember();
  return cachedRows<OnboardingDealRow>(SYNCED, "hubspot_deals", "id, name, stage_id, owner_id, delivery_owner_id, amount, created_at, start_date, target_date, completed_date, health, latest_update", ["id"], [["archived", false], ["pipeline_id", ONBOARDING_PIPELINE]]);
});

/** The CS Pipeline: one deal per live customer, for Customer Success. */
export const CS_PIPELINE = "2660655830";
// HubSpot's built-in Support Pipeline: where customer tickets live (New, Waiting on contact, Waiting on us, Closed).
export const TICKET_PIPELINE = "0";

export type CsDealRow = {
  id: number;
  name: string | null;
  stage_id: string | null;
  owner_id: number | null;
  /** Current MRR, kept up to date by customer success. */
  amount: number | null;
  created_at: string | null;
  cs_live_since: string | null;
  /** HubSpot's Deal segment: "SMB", "Enterprise" or empty. */
  deal_segment: string | null;
  cs_review_status: string | null;
  cs_review_asked_on: string | null;
  cs_testimonial_status: string | null;
  cs_testimonial_asked_on: string | null;
  cs_upsell_status: string | null;
  cs_upsell_asked_on: string | null;
};

/** Every live CS deal. */
export const readCsDeals = cache(async () => {
  await requireMember();
  return cachedRows<CsDealRow>(
    SYNCED,
    "hubspot_deals",
    "id, name, stage_id, owner_id, amount, created_at, cs_live_since, deal_segment, cs_review_status, cs_review_asked_on, cs_testimonial_status, cs_testimonial_asked_on, cs_upsell_status, cs_upsell_asked_on",
    ["id"],
    [["archived", false], ["pipeline_id", CS_PIPELINE]],
  );
});

/** Customer Success's quarterly checklist: its tasks (removed ones too) and every tick. */
export const readChecklistTasks = cache(async () => {
  await requireMember();
  return cachedRows<TaskRow>(SETTINGS, "cs_checklist_tasks", "id, label, position, archived_at", ["position", "id"]);
});

export const readChecklistDone = cache(async () => {
  await requireMember();
  return cachedRows<DoneRow>(SETTINGS, "cs_checklist_done", "deal_id, task_id, quarter_start, done_by_name, done_at", ["deal_id", "task_id", "quarter_start"]);
});

export type StageRow = { id: string; pipeline_id: string; label: string; display_order: number; is_closed: boolean };

/** Every pipeline's stages, with HubSpot's labels and order. */
export const readStages = cache(async () => {
  await requireMember();
  return cachedRows<StageRow>(SYNCED, "hubspot_stages", "id, pipeline_id, label, display_order, is_closed", ["pipeline_id", "display_order", "id"]);
});

/** Every stage change, oldest first within each deal. */
export const readStageHistory = cache(async () => {
  await requireMember();
  return cachedRows<HistoryRow>(SYNCED, "hubspot_deal_stage_history", "deal_id, stage_id, entered_at", ["deal_id", "entered_at", "stage_id"]);
});

/** Deals marked Pushed / inactive, with who marked them. */
export const readOverrides = cache(async () => {
  await requireMember();
  return cachedRows<OverrideRow>(SETTINGS, "deal_overrides", "deal_id, set_by_name, set_at", ["deal_id"]);
});

/** Lost deals someone marked reconnected (one mark per loss). */
export const readReconnects = cache(async () => {
  await requireMember();
  return cachedRows<ReconnectRow>(SETTINGS, "deal_reconnects", "deal_id, lost_at, reconnected_by_name, reconnected_at", ["deal_id", "lost_at"]);
});

/** The team roster from Settings. */
export const readTeam = cache(async () => {
  await requireMember();
  return cachedRows<TeamRow>(SETTINGS, "team_members", "hubspot_owner_id, full_name, display_name, email, role, ramp_start_month, email_check", ["hubspot_owner_id"]);
});

/** Everyone who owns records in HubSpot. */
export const readHubSpotOwners = cache(async () => {
  await requireMember();
  return cachedRows<HubSpotOwnerRow>(SYNCED, "hubspot_owners", "id, email, first_name, last_name, user_id, active", ["id"]);
});

export type DealLinkRow = { from_id: number; to_type: string; to_id: number };

/** What each deal is linked to in HubSpot: companies, contacts and other deals. */
export const readDealLinks = cache(async () => {
  await requireMember();
  return cachedRows<DealLinkRow>(SYNCED, "hubspot_associations", "from_id, to_type, to_id", ["from_id", "to_type", "to_id"], [["from_type", "deal"]]);
});

/** Customer tickets: HubSpot tickets, their statuses, and the deals they're on. */
export const readTickets = cache(async () => {
  await requireMember();
  return cachedRows<{ id: number; pipeline_id: string | null; stage_id: string | null; created_at: string | null }>(SYNCED, "hubspot_tickets", "id, pipeline_id, stage_id, created_at", ["id"], [["archived", false]]);
});

export const readTicketStages = cache(async () => {
  await requireMember();
  return cachedRows<{ id: string; pipeline_id: string; label: string; display_order: number; is_closed: boolean }>(SYNCED, "hubspot_ticket_stages", "id, pipeline_id, label, display_order, is_closed", ["pipeline_id", "display_order", "id"]);
});

export const readTicketLinks = cache(async () => {
  await requireMember();
  return cachedRows<{ from_id: number; to_id: number }>(SYNCED, "hubspot_associations", "from_id, to_id", ["from_id", "to_id"], [["from_type", "ticket"], ["to_type", "deal"]]);
});
