"use server";

import { refresh, updateTag } from "next/cache";
import { requireSection, shortName } from "@/lib/auth";
import { quarterFor } from "@/lib/customers/checklist";
import { STUCK_MINUTES } from "@/lib/customers/suggestions";
import { startCustomerSuccess } from "@/lib/customers/start";
import { createCustomerTicket, settleStuck, type StuckRow } from "@/lib/customers/ticket-create";
import type { NewTicket } from "@/lib/customers/tickets";
import { CS_PIPELINE } from "@/lib/data/base";
import { SETTINGS, SYNCED } from "@/lib/data/cached";
import { HubSpotClient, HubSpotError } from "@/lib/hubspot/client";
import { mapTicket, PROPERTIES } from "@/lib/hubspot/mappers";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { pacificDateKey } from "@/lib/time/pacific";

// The quarterly checklist: ticking a task for a customer, and editing the
// list of tasks. Anyone who sees Customer Success can do both (admins see
// every section). Writes run as the logged-in user, so the database applies
// the same rule (supabase/migrations/20261102020000_cs_checklist.sql).
//
// And customer tickets: creating one on a customer's CS deal, and changing a
// ticket's status. Both are saved in HubSpot, then copied into the dashboard.

export type ChecklistResult = { error?: string; ok?: boolean };

const MAX_LABEL = 200;

/** Ticks or unticks a task for a customer's current quarter, worked out here from the CS deal's creation date. */
export async function setChecklistItem(dealId: number, taskId: number, done: boolean): Promise<ChecklistResult> {
  const me = await requireSection("customers");
  // Always refresh: it updates the list on screen, and returning without it
  // crashes Next.js 16.4 in dev mode (see settings/actions.ts).
  refresh();
  if (!Number.isSafeInteger(dealId) || !Number.isSafeInteger(taskId)) return { error: "Unknown task." };

  const db = await createClient();
  const { data: deal, error: dealError } = await db.from("hubspot_deals").select("created_at, pipeline_id").eq("id", dealId).eq("archived", false).maybeSingle();
  if (dealError) return { error: `Couldn't read the deal: ${dealError.message}` };
  if (!deal || deal.pipeline_id !== CS_PIPELINE) return { error: "This isn't a customer in the CS Pipeline any more." };
  const today = pacificDateKey(new Date());
  const quarterStart = quarterFor(deal.created_at ? pacificDateKey(deal.created_at) : today, today).start;

  if (done) {
    const { data: task, error: taskError } = await db.from("cs_checklist_tasks").select("id").eq("id", taskId).is("archived_at", null).maybeSingle();
    if (taskError) return { error: `Couldn't read the task: ${taskError.message}` };
    if (!task) return { error: "That task was removed from the checklist." };
    const { error } = await db.from("cs_checklist_done").insert({ deal_id: dealId, task_id: taskId, quarter_start: quarterStart, done_by: me.id, done_by_name: shortName(me) });
    if (error && error.code !== "23505") return { error: error.code === "42501" ? "Only people who see Customer Success can tick tasks." : `Couldn't save: ${error.message}` };
  } else {
    const { error } = await db.from("cs_checklist_done").delete().eq("deal_id", dealId).eq("task_id", taskId).eq("quarter_start", quarterStart);
    if (error) return { error: `Couldn't save: ${error.message}` };
  }
  return saved();
}

function cleanLabel(raw: string): string | null {
  const label = raw.replace(/\s+/g, " ").trim();
  return label && label.length <= MAX_LABEL ? label : null;
}

/** Adds a task to the end of the checklist. Every customer gets it from this quarter on. */
export async function addChecklistTask(raw: string): Promise<ChecklistResult> {
  const me = await requireSection("customers");
  refresh(); // see setChecklistItem
  const label = cleanLabel(raw);
  if (!label) return { error: `Write the task in 1 to ${MAX_LABEL} characters.` };

  const db = await createClient();
  const { data: last, error: readError } = await db.from("cs_checklist_tasks").select("position").is("archived_at", null).order("position", { ascending: false }).limit(1).maybeSingle();
  if (readError) return { error: `Couldn't read the checklist: ${readError.message}` };
  const { error } = await db.from("cs_checklist_tasks").insert({ label, position: (last?.position ?? -1) + 1, created_by_name: shortName(me) });
  if (error) return { error: error.code === "42501" ? "Only people who see Customer Success can edit the checklist." : `Couldn't save: ${error.message}` };
  return saved();
}

/** Renames a task. Ticks already made keep counting. */
export async function renameChecklistTask(taskId: number, raw: string): Promise<ChecklistResult> {
  await requireSection("customers");
  refresh(); // see setChecklistItem
  const label = cleanLabel(raw);
  if (!label) return { error: `Write the task in 1 to ${MAX_LABEL} characters.` };
  if (!Number.isSafeInteger(taskId)) return { error: "Unknown task." };
  return update(taskId, { label });
}

/** Removes a task from the checklist. It's archived, so past quarters keep their record. */
export async function removeChecklistTask(taskId: number): Promise<ChecklistResult> {
  await requireSection("customers");
  refresh(); // see setChecklistItem
  if (!Number.isSafeInteger(taskId)) return { error: "Unknown task." };
  return update(taskId, { archived_at: new Date().toISOString() });
}

/** Moves a task one place up or down by swapping it with its neighbour. */
export async function moveChecklistTask(taskId: number, direction: "up" | "down"): Promise<ChecklistResult> {
  await requireSection("customers");
  refresh(); // see setChecklistItem
  const db = await createClient();
  const { data: rows, error } = await db.from("cs_checklist_tasks").select("id, position").is("archived_at", null).order("position").order("id");
  if (error) return { error: `Couldn't read the checklist: ${error.message}` };
  const i = rows.findIndex((r) => r.id === taskId);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= rows.length) return saved();
  // Renumber the whole list in its new order, so equal positions can't tie.
  const order = rows.map((r) => r.id);
  [order[i], order[j]] = [order[j], order[i]];
  for (const [position, id] of order.entries()) {
    if (rows.find((r) => r.id === id)!.position === position) continue;
    const res = await update(id, { position });
    if (res.error) return res;
  }
  return saved();
}

async function update(taskId: number, patch: { label?: string; archived_at?: string; position?: number }): Promise<ChecklistResult> {
  const db = await createClient();
  const { data, error } = await db.from("cs_checklist_tasks").update(patch).eq("id", taskId).select("id");
  if (error) return { error: `Couldn't save: ${error.message}` };
  if (!data?.length) return { error: "Only people who see Customer Success can edit the checklist." };
  return saved();
}

/** The Customer Success page reads the checklist from the cache: clear it so the change shows now. */
function saved(): ChecklistResult {
  updateTag(SETTINGS);
  return { ok: true };
}

/** Moves a customer's ticket to another status in HubSpot, then copies it into the dashboard so it shows now. */
export async function setTicketStatus(ticketId: number, statusId: string): Promise<ChecklistResult> {
  await requireSection("customers");
  refresh(); // see setChecklistItem
  if (!Number.isSafeInteger(ticketId) || !statusId) return { error: "Unknown ticket." };
  const token = process.env.HUBSPOT_ACCESS_TOKEN?.trim();
  if (!token) return { error: "HUBSPOT_ACCESS_TOKEN is not set." };

  // Read as this person: it must be a ticket on a CS deal they can see.
  const db = await createClient();
  const [ticketRes, linksRes] = await Promise.all([
    db.from("hubspot_tickets").select("id, pipeline_id, stage_id").eq("id", ticketId).eq("archived", false).maybeSingle(),
    db.from("hubspot_associations").select("to_id").eq("from_type", "ticket").eq("from_id", ticketId).eq("to_type", "deal"),
  ]);
  if (ticketRes.error || linksRes.error) return { error: `Couldn't read the ticket: ${(ticketRes.error ?? linksRes.error)!.message}` };
  const ticket = ticketRes.data;
  if (!ticket) return { error: "That ticket isn't in the dashboard any more. It may have been deleted in HubSpot." };
  const dealIds = (linksRes.data ?? []).map((l) => l.to_id as number);
  const { data: csDeals, error: dealError } = dealIds.length ? await db.from("hubspot_deals").select("id").in("id", dealIds).eq("pipeline_id", CS_PIPELINE).eq("archived", false) : { data: [], error: null };
  if (dealError) return { error: `Couldn't read the ticket's deal: ${dealError.message}` };
  if (!csDeals?.length) return { error: "That ticket isn't on a customer's CS deal any more." };
  if (ticket.stage_id === statusId) return { ok: true };
  const { data: status, error: statusError } = await db.from("hubspot_ticket_stages").select("id").eq("id", statusId).eq("pipeline_id", ticket.pipeline_id ?? "").maybeSingle();
  if (statusError) return { error: `Couldn't read the statuses: ${statusError.message}` };
  if (!status) return { error: "That status isn't in the ticket's pipeline. Refresh the page." };

  const hs = new HubSpotClient(token);
  try {
    await hs.update("tickets", String(ticketId), { hs_pipeline_stage: statusId });
  } catch (err) {
    if (err instanceof HubSpotError && err.status === 403) return { error: "The dashboard's HubSpot key can't change tickets. Tick the tickets write permission on its private app in HubSpot." };
    if (err instanceof HubSpotError && err.status === 404) return { error: "That ticket was deleted in HubSpot." };
    return { error: `HubSpot didn't take it: ${err instanceof Error ? err.message : String(err)}` };
  }

  // HubSpot sets the closed date itself: read the ticket back and save it.
  try {
    const [full] = await hs.batchRead("tickets", [String(ticketId)], PROPERTIES.ticket);
    const row = full ? mapTicket(full) : { id: ticketId, stage_id: statusId };
    const { error } = await createAdminClient().from("hubspot_tickets").update({ ...row, synced_at: new Date().toISOString() }).eq("id", ticketId);
    if (error) throw new Error(error.message);
  } catch (err) {
    return { error: `Saved in HubSpot, but the dashboard shows it after the next sync (${err instanceof Error ? err.message : String(err)}).` };
  }
  updateTag(SYNCED);
  return { ok: true };
}

/** gone: someone else handled the suggestion meanwhile, so its card is no longer shown. */
export type CreateTicketResult = { id?: number; warning?: string; error?: string; gone?: boolean };

/** Creates a ticket on a customer's CS deal in HubSpot: from the form, an email, or a suggestion. */
export async function createTicket(input: NewTicket): Promise<CreateTicketResult> {
  const me = await requireSection("customers");
  refresh(); // see setChecklistItem
  const result = await createCustomerTicket(input, { userId: me.id, name: shortName(me) });
  if ("error" in result) return { error: result.error, gone: result.gone };
  updateTag(SYNCED);
  return result;
}

/** Drops a suggested ticket. It isn't suggested again. */
export async function dismissSuggestion(suggestionId: number): Promise<SettleResult> {
  const me = await requireSection("customers");
  refresh(); // see setChecklistItem
  if (!Number.isSafeInteger(suggestionId)) return { error: "Unknown suggestion." };
  const { data, error } = await createAdminClient()
    .from("ticket_suggestions")
    .update({ status: "dismissed", decided_at: new Date().toISOString(), decided_by: me.id, decided_by_name: shortName(me) })
    .eq("id", suggestionId)
    .eq("status", "pending")
    .select("id");
  if (error) return { error: `Couldn't save: ${error.message}` };
  if (!data.length) return { error: "Someone else already handled this suggestion.", gone: true };
  return { ok: true };
}

/**
 * Settles a ticket that got no answer from HubSpot while being created:
 * "check" searches HubSpot for it (found: created; not: back to pending),
 * "in_hubspot" takes someone's word that it's there. The 15-minute job also
 * checks on its own.
 */
export async function settleStuckSuggestion(suggestionId: number, how: "check" | "in_hubspot"): Promise<SettleResult> {
  const me = await requireSection("customers");
  refresh(); // see setChecklistItem
  if (!Number.isSafeInteger(suggestionId)) return { error: "Unknown suggestion." };
  const db = createAdminClient();
  const stuckBefore = new Date(Date.now() - STUCK_MINUTES * 60_000).toISOString();
  if (how === "in_hubspot") {
    const { data, error } = await db
      .from("ticket_suggestions")
      .update({ status: "created", decided_at: new Date().toISOString(), decided_by: me.id, decided_by_name: shortName(me) })
      .eq("id", suggestionId)
      .eq("status", "creating")
      .lt("claimed_at", stuckBefore)
      .select("id");
    if (error) return { error: `Couldn't save: ${error.message}` };
    if (!data.length) return { error: "Someone else already settled this.", gone: true };
    return { ok: true, message: "Marked as created." };
  }
  const token = process.env.HUBSPOT_ACCESS_TOKEN?.trim();
  if (!token) return { error: "HUBSPOT_ACCESS_TOKEN is not set." };
  const { data: row, error } = await db.from("ticket_suggestions").select("id, deal_id, email_id, subject, claimed_at").eq("id", suggestionId).eq("status", "creating").lt("claimed_at", stuckBefore).maybeSingle();
  if (error) return { error: `Couldn't read the suggestion: ${error.message}` };
  if (!row) return { error: "Someone else already settled this.", gone: true };
  try {
    const { found } = await settleStuck(db, new HubSpotClient(token), row as StuckRow);
    updateTag(SYNCED);
    return { ok: true, message: found !== null ? `Found it in HubSpot and marked it created: "${row.subject}".` : "It isn't in HubSpot, so it's back with the suggestions to create again." };
  } catch (err) {
    return { error: `Couldn't check HubSpot: ${err instanceof Error ? err.message : String(err)}. Try again.` };
  }
}

export type SettleResult = { ok?: boolean; message?: string; error?: string; gone?: boolean };

export type StartCsState = { error?: string; message?: string };

// Customer Success team or admins: create the CS deal for an onboarding deal handed to CS.
export async function startCustomerSuccessAction(_prev: StartCsState, formData: FormData): Promise<StartCsState> {
  await requireSection("customers");
  const field = (k: string) => (typeof formData.get(k) === "string" ? (formData.get(k) as string) : "");
  const result = await startCustomerSuccess({ onboardingId: Number(field("onboarding_id")), ownerId: Number(field("owner_id")), name: field("name"), liveSince: field("live_since") });
  // Every return refreshes: Next.js 16.4 (dev) crashes on cookies() otherwise (see settings/actions.ts).
  refresh();
  if ("error" in result) return { error: result.error };
  // The new CS deal is in the dashboard's copy already: show it in this response, not on the next visit.
  updateTag(SYNCED);
  return { message: "Customer Success started. They're on the customer list now." };
}
