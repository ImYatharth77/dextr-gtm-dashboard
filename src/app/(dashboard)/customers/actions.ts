"use server";

import { refresh, updateTag } from "next/cache";
import { requireSection, shortName } from "@/lib/auth";
import { quarterFor } from "@/lib/customers/checklist";
import { CS_PIPELINE } from "@/lib/data/base";
import { SETTINGS } from "@/lib/data/cached";
import { createClient } from "@/lib/supabase/server";
import { pacificDateKey } from "@/lib/time/pacific";

// The quarterly checklist: ticking a task for a customer, and editing the
// list of tasks. Anyone who sees Customer Success can do both (admins see
// every section). Writes run as the logged-in user, so the database applies
// the same rule (supabase/migrations/20261102020000_cs_checklist.sql).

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
