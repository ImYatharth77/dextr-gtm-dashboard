"use server";

import { refresh, updateTag } from "next/cache";
import { requireAdmin, type Profile } from "@/lib/auth";
import { SETTINGS } from "@/lib/data/cached";
import { loadMembers } from "@/lib/forecast/load";
import { SELLER_ROLES } from "@/lib/settings-form";
import { createClient } from "@/lib/supabase/server";
import { EMPTY_PLAN, keepManualSellers, ownerClash, parsePlan, type PlanLine, type SalesPlan, type TeamPerson } from "@/lib/targets/plan";

// Admin only: Settings → Targets. The plan is replaced whole from a paste of
// the model's seller table; the paste is always parsed here, never trusted
// from the browser. Writes go through the admin's own login, so the
// database's admin-only rule on app_settings applies as well as this check.

export type CheckResult = { lines: PlanLine[] } | { error: string };
export type TargetsResult = { message?: string; error?: string };

/** Everyone a plan line can belong to: the selling roles on the Team tab. */
async function sellers(): Promise<TeamPerson[]> {
  return (await loadMembers()).filter((m) => SELLER_ROLES.includes(m.role)).map((m) => ({ ownerId: m.ownerId, fullName: m.name }));
}

const namer = (team: TeamPerson[]) => (id: number) => team.find((p) => p.ownerId === id)?.fullName ?? `Owner ${id}`;

/** The paste read against the saved plan (keeping sellers set by hand), or what's wrong with it. */
async function readPaste(text: unknown, previous: SalesPlan | null): Promise<CheckResult> {
  if (typeof text !== "string" || !text.trim()) return { error: "Paste the seller table first." };
  if (text.length > MAX_PASTE) return { error: "That paste is too long. Copy only the seller table from the Revenue sheet." };
  const team = await sellers();
  const parsed = parsePlan(text, team);
  if ("error" in parsed) return parsed;
  const lines = previous ? keepManualSellers(parsed.lines, previous) : parsed.lines;
  const clash = ownerClash(lines, namer(team));
  return clash ? { error: `${clash} Change the sellers in the table above, or the names in the model, then check again.` } : { lines };
}

/** The plan as saved now, read straight from the database so nothing saved a moment ago is lost. */
async function savedPlan(db: Awaited<ReturnType<typeof createClient>>): Promise<SalesPlan | { error: string }> {
  const { data, error } = await db.from("app_settings").select("value").eq("key", "sales_targets").maybeSingle();
  if (error) return { error: `Couldn't read the current targets: ${error.message}` };
  if (!data) return { error: "Targets aren't set up in the database yet: run the sales_targets migration first." };
  const v = data.value as Partial<SalesPlan>;
  return { ...EMPTY_PLAN, ...v, lines: Array.isArray(v.lines) ? v.lines : [] };
}

async function write(db: Awaited<ReturnType<typeof createClient>>, me: Profile, plan: SalesPlan): Promise<string | null> {
  const { data, error } = await db
    .from("app_settings")
    .update({ value: plan, updated_by: me.id, updated_at: new Date().toISOString() })
    .eq("key", "sales_targets")
    .select("key");
  if (error) return `Couldn't save: ${error.message}. Nothing was changed.`;
  if (!data?.length) return "Couldn't save: the targets row is missing or you can't change it. Nothing was changed.";
  return null;
}

const MAX_PASTE = 200_000;

/** Reads a paste without saving it, so the admin sees what would be imported. */
export async function checkPlan(text: string): Promise<CheckResult> {
  await requireAdmin();
  refresh(); // see saveSettings in ./actions
  const previous = await savedPlan(await createClient());
  return readPaste(text, "error" in previous ? null : previous);
}

/** Replaces the plan with the paste. */
export async function importPlan(text: string): Promise<TargetsResult> {
  const me = await requireAdmin();
  const db = await createClient();
  const previous = await savedPlan(db);
  if ("error" in previous) return done(previous);
  const read = await readPaste(text, previous);
  if ("error" in read) return done(read);
  const plan: SalesPlan = {
    lines: read.lines,
    importedAt: new Date().toISOString(),
    importedBy: me.display_name || me.full_name || me.email,
  };
  const error = await write(db, me, plan);
  if (error) return done({ error });
  updateTag(SETTINGS);
  return done({ message: `Imported ${plan.lines.length} lines. Targets use them straight away.` });
}

/** Sets who sells one line (none: an unhired seat). Kept when the plan is imported again. */
export async function setLineSellers(key: string, ownerIds: number[]): Promise<TargetsResult> {
  const me = await requireAdmin();
  if (typeof key !== "string" || !Array.isArray(ownerIds)) return done({ error: "Unknown line." });
  const people = await sellers();
  const team = new Set(people.map((p) => p.ownerId));
  const ids = [...new Set(ownerIds)];
  if (!ids.every((id) => Number.isSafeInteger(id) && team.has(id))) return done({ error: "Pick people from the sales team (Team tab)." });
  const db = await createClient();
  const previous = await savedPlan(db);
  if ("error" in previous) return done(previous);
  const line = previous.lines.find((l) => l.key === key);
  if (!line) return done({ error: "That line isn't in the plan any more. Reload the page." });
  const plan: SalesPlan = { ...previous, lines: previous.lines.map((l) => (l.key === key ? { ...l, ownerIds: ids, manual: true } : l)) };
  // A seller is on one line only, so their deals aren't counted twice.
  const clash = ownerClash(plan.lines, namer(people));
  if (clash) return done({ error: `${clash} Take them off the other line first.` });
  const error = await write(db, me, plan);
  if (error) return done({ error });
  updateTag(SETTINGS);
  return done({ message: `Saved who sells ${line.name}.` });
}

// Every return refreshes: see saveSettings in ./actions.
function done(r: TargetsResult): TargetsResult {
  refresh();
  return r;
}
