import "server-only";
import { createClient } from "@/lib/supabase/server";

export type SyncRun = {
  id: number;
  source: string;
  trigger: "cron" | "manual" | "refresh";
  status: "running" | "success" | "partial" | "failed";
  started_at: string;
  finished_at: string | null;
  counts: Record<string, number>;
  error: string | null;
};

const COLUMNS = "id, source, trigger, status, started_at, finished_at, counts, error";

/** The most recent sync runs for a source, newest first. */
export async function recentRuns(source: string, limit = 10): Promise<SyncRun[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sync_runs")
    .select(COLUMNS)
    .eq("source", source)
    .order("started_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Couldn't read sync history: ${error.message}`);
  return (data ?? []) as SyncRun[];
}

/** When data last came in from a source (a full or partial sync). */
export async function lastSyncedAt(source: string): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sync_runs")
    .select("finished_at")
    .eq("source", source)
    .in("status", ["success", "partial"])
    .order("finished_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return data?.finished_at ?? null;
}
