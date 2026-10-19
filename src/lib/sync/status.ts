import "server-only";
import { cache } from "react";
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

/**
 * When data last came in from a source (a full or partial sync). Throws if
 * it can't be read, so a failure never looks like "not synced yet".
 */
export const lastSyncedAt = cache(async (source: string): Promise<string | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sync_runs")
    .select("finished_at")
    .eq("source", source)
    .in("status", ["success", "partial"])
    .order("finished_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Couldn't read sync status: ${error.message}`);
  return data?.finished_at ?? null;
});
