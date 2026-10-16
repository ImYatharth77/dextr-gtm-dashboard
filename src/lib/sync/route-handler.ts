import "server-only";
import { timingSafeEqual } from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { SyncResult, SyncTrigger } from "./hubspot-sync";

type Runner = (opts: { trigger: SyncTrigger; userId?: string | null }) => Promise<SyncResult>;

// The POST handler for /api/sync/<source>. Two callers:
// - Supabase's scheduler every 15 minutes, with "Authorization: Bearer
//   <CRON_SECRET>". It gets an immediate 202 and the sync runs afterwards.
// - The Refresh now button, as a logged-in user. It waits for the result.
export function syncRoute(source: string, run: Runner) {
  return async function POST(request: NextRequest) {
    if (hasCronSecret(request)) {
      after(async () => {
        const result = await run({ trigger: "cron" });
        console.log(`Scheduled ${source} sync:`, JSON.stringify(result));
      });
      return NextResponse.json({ status: "started" }, { status: 202 });
    }

    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    const userId = data?.claims?.sub;
    if (!userId) return NextResponse.json({ error: "Log in first." }, { status: 401 });

    // Pressing Refresh again within a minute of a finished sync does nothing.
    const { data: recent } = await createAdminClient()
      .from("sync_runs")
      .select("finished_at")
      .eq("source", source)
      .in("status", ["success", "partial"])
      .gte("finished_at", new Date(Date.now() - 60_000).toISOString())
      .limit(1);
    if (recent?.length) {
      return NextResponse.json({ status: "skipped", reason: "Synced less than a minute ago." });
    }

    const result = await run({ trigger: "refresh", userId });
    return NextResponse.json(result, { status: result.status === "failed" ? 502 : 200 });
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
