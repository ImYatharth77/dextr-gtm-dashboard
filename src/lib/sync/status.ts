import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { cache } from "react";
import { requireMember } from "@/lib/data/base";
import { SYNCED } from "@/lib/data/cached";
import { createAdminClient } from "@/lib/supabase/admin";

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

// From the shared cache, which each sync refreshes when it finishes, so the
// time is always the latest one.
async function cachedLastSynced(source: string): Promise<string | null> {
  "use cache: remote";
  cacheLife({ stale: 300, revalidate: 900, expire: 3600 });
  cacheTag(SYNCED);
  const { data, error } = await createAdminClient()
    .from("sync_runs")
    .select("finished_at")
    .eq("source", source)
    .in("status", ["success", "partial"])
    .order("finished_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Couldn't read sync status: ${error.message}`);
  return data?.finished_at ?? null;
}

/**
 * When data last came in from a source (a full or partial sync). Throws if
 * it can't be read, so a failure never looks like "not synced yet".
 */
export const lastSyncedAt = cache(async (source: string): Promise<string | null> => {
  await requireMember();
  return cachedLastSynced(source);
});
