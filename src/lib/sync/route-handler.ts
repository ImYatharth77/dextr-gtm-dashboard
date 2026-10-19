import "server-only";
import { timingSafeEqual } from "node:crypto";
import { revalidateTag } from "next/cache";
import { after, NextResponse, type NextRequest } from "next/server";
import { SYNCED } from "@/lib/data/cached";
import { oneLineError } from "@/lib/error-text";
import { canViewLogs, describeError, logEvent } from "@/lib/logs";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { SyncResult, SyncTrigger } from "./hubspot-sync";

type Runner = (opts: { trigger: SyncTrigger; userId?: string | null }) => Promise<SyncResult>;

/**
 * New data is in: the next page view reads it fresh rather than from the
 * 15-minute cache (lib/data/cached.ts). A partial run still saved some.
 */
function markSynced(source: string) {
  try {
    revalidateTag(SYNCED, { expire: 0 });
  } catch (err) {
    // The cache then refreshes on its own within 15 minutes.
    console.error(`Couldn't refresh the cache after the ${source} sync:`, err);
  }
}

/** Failed and partly finished syncs go to the Logs page; crashes too. */
async function runAndLog(source: string, run: Runner, opts: { trigger: SyncTrigger; userId?: string | null }): Promise<SyncResult> {
  try {
    const raw = await run(opts);
    // A service that's down can answer with a whole HTML page; keep one line of it.
    const result: SyncResult = "error" in raw && raw.error ? { ...raw, error: oneLineError(raw.error) } : raw;
    if (result.status !== "failed") markSynced(source);
    if (result.status === "failed" || result.status === "partial") {
      await logEvent({
        level: result.status === "failed" ? "error" : "warn",
        source: `sync:${source}`,
        message: result.status === "failed" ? `${source} sync failed: ${result.error ?? "no reason given"}` : `${source} sync stopped early; the next run continues`,
        path: `/api/sync/${source}`,
        detail: { trigger: opts.trigger, runId: result.runId, counts: result.counts },
      });
    }
    return result;
  } catch (err) {
    const { message, detail } = describeError(err);
    await logEvent({ level: "error", source: `sync:${source}`, message: `${source} sync crashed: ${message}`, path: `/api/sync/${source}`, detail: { ...detail, trigger: opts.trigger } });
    return { status: "failed", runId: -1, counts: {}, error: message };
  }
}

// The POST handler for /api/sync/<source>. Two callers:
// - Supabase's scheduler every 15 minutes, with "Authorization: Bearer
//   <CRON_SECRET>". It gets an immediate 202 and the sync runs afterwards.
// - The Refresh now button, as a logged-in user. It waits for the result.
export function syncRoute(source: string, run: Runner) {
  return async function POST(request: NextRequest) {
    if (hasCronSecret(request)) {
      after(async () => {
        const result = await runAndLog(source, run, { trigger: "cron" });
        console.log(`Scheduled ${source} sync:`, JSON.stringify(result));
      });
      return NextResponse.json({ status: "started" }, { status: 202 });
    }

    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    const userId = data?.claims?.sub;
    if (!userId) {
      // A wrong scheduler secret looks like this; worth knowing about.
      if (request.headers.get("authorization")) {
        await logEvent({ level: "warn", source: `sync:${source}`, message: `${source} sync was called with a secret that doesn't match CRON_SECRET`, path: `/api/sync/${source}` });
      }
      return NextResponse.json({ error: "Log in first." }, { status: 401 });
    }

    // Pressing Refresh again soon after a run started does nothing, so presses
    // don't stack up long syncs or spend HubSpot's API allowance.
    const { data: recent, error: recentError } = await createAdminClient()
      .from("sync_runs")
      .select("status")
      .eq("source", source)
      .gte("started_at", new Date(Date.now() - 2 * 60_000).toISOString())
      .neq("status", "failed")
      .limit(1);
    if (recentError) return NextResponse.json({ status: "failed", error: "Couldn't check recent syncs." }, { status: 502 });
    if (recent?.length) {
      return NextResponse.json({ status: "skipped", reason: recent[0].status === "running" ? "A sync is already running." : "Synced less than 2 minutes ago." });
    }

    const result = await runAndLog(source, run, { trigger: "refresh", userId });
    // The full error is on the Logs page; people only see what to do next.
    const shown = result.status === "failed" && !(await canViewLogs()) ? { ...result, error: "The sync failed. It's in the logs; try again in a few minutes." } : result;
    return NextResponse.json(shown, { status: result.status === "failed" ? 502 : 200 });
  };
}

export function hasCronSecret(request: NextRequest): boolean {
  return secretMatches(process.env.CRON_SECRET, (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
}

/** Constant-time comparison, false if either side is missing. */
export function secretMatches(expected: string | undefined, given: string | null | undefined): boolean {
  const e = expected?.trim();
  const g = given?.trim();
  if (!e || !g) return false;
  const a = Buffer.from(g);
  const b = Buffer.from(e);
  return a.length === b.length && timingSafeEqual(a, b);
}
