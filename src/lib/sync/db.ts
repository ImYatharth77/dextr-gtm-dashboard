import "server-only";
import { oneLineError } from "@/lib/error-text";
import type { SupabaseClient } from "@supabase/supabase-js";

// Helpers shared by the HubSpot and Aircall syncs.

export function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Where a source's object sync got to last time. */
export async function readCursor(db: SupabaseClient, source: string, object: string): Promise<Date | null> {
  const { data, error } = await db
    .from("sync_state")
    .select("cursor_at")
    .eq("source", source)
    .eq("object", object)
    .maybeSingle();
  if (error) throw new Error(`Couldn't read sync progress: ${error.message}`);
  return data?.cursor_at ? new Date(data.cursor_at) : null;
}

/** A sync point and when it was last saved (the LinkedIn job reads each account about hourly). */
export async function readSyncState(db: SupabaseClient, source: string, object: string): Promise<{ cursor: Date | null; savedAt: Date | null }> {
  const { data, error } = await db.from("sync_state").select("cursor_at, updated_at").eq("source", source).eq("object", object).maybeSingle();
  if (error) throw new Error(`Couldn't read sync progress: ${error.message}`);
  return { cursor: data?.cursor_at ? new Date(data.cursor_at) : null, savedAt: data?.updated_at ? new Date(data.updated_at) : null };
}

export async function writeCursor(db: SupabaseClient, source: string, object: string, at: Date) {
  const { error } = await db
    .from("sync_state")
    .upsert({ source, object, cursor_at: at.toISOString(), updated_at: new Date().toISOString() }, { onConflict: "source,object" });
  if (error) throw new Error(`Couldn't save sync progress: ${error.message}`);
}

/**
 * Works out again which deal each Aircall call belongs to, and which calls
 * HubSpot already has. Runs after every sync. A problem here is logged but
 * doesn't fail the sync. Returns how many calls matched, or null.
 */
export async function refreshCallMatches(db: SupabaseClient): Promise<number | null> {
  const { data, error } = await db.rpc("refresh_call_matches");
  if (error) {
    console.error("Couldn't match Aircall calls to deals:", error.message);
    const { logEvent } = await import("@/lib/logs");
    await logEvent({ level: "warn", source: "sync:matching", message: `Couldn't match Aircall calls to deals: ${error.message}` });
    return null;
  }
  return data as number;
}

/** Saves rows 500 at a time. */
export async function upsert(db: SupabaseClient, table: string, rows: object[], onConflict: string) {
  for (const chunk of chunks(rows, 500)) {
    const { error } = await db.from(table).upsert(chunk, { onConflict });
    if (error) throw new Error(`Couldn't save to ${table}: ${error.message}`);
  }
}

/** Starts a sync run, or returns null if one is already running for this source. */
export async function beginRun(db: SupabaseClient, source: string, trigger: string, userId: string | null) {
  const { data, error } = await db.rpc("begin_sync_run", { p_source: source, p_trigger: trigger, p_user: userId });
  if (error) throw new Error(`Couldn't start the sync: ${error.message}`);
  return data as number | null;
}

export async function finishRun(
  db: SupabaseClient,
  runId: number,
  status: "success" | "partial" | "failed",
  counts: Record<string, number>,
  error?: string,
) {
  const { error: dbError } = await db
    .from("sync_runs")
    .update({ status, finished_at: new Date().toISOString(), counts, error: error ? oneLineError(error) : null })
    .eq("id", runId);
  if (dbError) console.error("Couldn't record the end of the sync run:", dbError.message);
}
