import "server-only";
import { AircallClient, mapCall } from "@/lib/aircall/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { beginRun, finishRun, readCursor, refreshCallMatches, upsert, writeCursor } from "./db";
import type { SyncResult, SyncTrigger } from "./hubspot-sync";

// Aircall keeps six months of calls. The first sync starts there.
const HISTORY_DAYS = 183;
// Calls change after they start (they end, get tags and comments), so each run
// re-reads the last day of calls as well as new ones.
const OVERLAP_SEC = 24 * 60 * 60;
// Vercel stops a function at 300 seconds; save progress and stop at 240.
const DEFAULT_BUDGET_MS = 240_000;

export async function runAircallSync(opts: { trigger: SyncTrigger; userId?: string | null; budgetMs?: number }): Promise<SyncResult> {
  const apiId = process.env.AIRCALL_API_ID?.trim();
  const apiToken = process.env.AIRCALL_API_TOKEN?.trim();
  if (!apiId || !apiToken) return { status: "skipped", reason: "AIRCALL_API_ID and AIRCALL_API_TOKEN are not set." };

  const db = createAdminClient();
  const runId = await beginRun(db, "aircall", opts.trigger, opts.userId ?? null);
  if (runId === null) return { status: "skipped", reason: "An Aircall sync is already running." };

  const startedAt = Date.now();
  const deadline = startedAt + (opts.budgetMs ?? DEFAULT_BUDGET_MS);
  const ac = new AircallClient(apiId, apiToken);
  const counts: Record<string, number> = {};
  let status: "success" | "partial" | "failed" = "success";
  let errorMessage: string | undefined;

  try {
    const users = await ac.users();
    const now = new Date().toISOString();
    await upsert(
      db,
      "aircall_users",
      users.map((u) => ({
        id: u.id,
        email: u.email?.trim().toLowerCase() || null,
        name: u.name?.trim() || null,
        available: u.available ?? null,
        synced_at: now,
      })),
      "id",
    );
    counts.users = users.length;

    const cursor = await readCursor(db, "aircall", "call");
    const sinceSec = cursor ? cursor.getTime() / 1000 : startedAt / 1000 - HISTORY_DAYS * 86400;
    let synced = 0;
    for await (const page of ac.callsSince(sinceSec)) {
      const syncedAt = new Date().toISOString();
      await upsert(db, "aircall_calls", page.map((c) => ({ ...mapCall(c), synced_at: syncedAt })), "id");
      synced += page.length;
      const lastStarted = Math.max(...page.map((c) => c.started_at ?? 0));
      // Save progress: start next time from the latest call seen, minus the
      // overlap once we've caught up to the present.
      const resumeSec = Math.min(lastStarted, startedAt / 1000 - OVERLAP_SEC);
      if (resumeSec > sinceSec) await writeCursor(db, "aircall", "call", new Date(resumeSec * 1000));
      if (Date.now() > deadline) {
        status = "partial";
        break;
      }
    }
    counts.call = synced;
  } catch (err) {
    status = "failed";
    errorMessage = err instanceof Error ? err.message : String(err);
    console.error("Aircall sync failed:", err);
  }

  counts.aircall_requests = ac.requestCount;
  if (status !== "failed") {
    const matched = await refreshCallMatches(db);
    if (matched !== null) counts.call_matches = matched;
  }
  await finishRun(db, runId, status, counts, errorMessage);
  return { status, runId, counts, error: errorMessage };
}
