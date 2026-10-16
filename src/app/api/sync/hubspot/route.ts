import { timingSafeEqual } from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { runHubSpotSync } from "@/lib/sync/hubspot-sync";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Vercel's free plan allows up to 300 seconds per request.
export const maxDuration = 300;

// Two callers:
// - Supabase's scheduler every 15 minutes, with "Authorization: Bearer
//   <CRON_SECRET>". It gets an immediate 202 and the sync runs afterwards.
// - The Refresh now button, as a logged-in user. It waits for the result.
export async function POST(request: NextRequest) {
  if (isCron(request)) {
    after(async () => {
      const result = await runHubSpotSync({ trigger: "cron" });
      console.log("Scheduled HubSpot sync:", JSON.stringify(result));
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
    .eq("source", "hubspot")
    .in("status", ["success", "partial"])
    .gte("finished_at", new Date(Date.now() - 60_000).toISOString())
    .limit(1);
  if (recent?.length) {
    return NextResponse.json({ status: "skipped", reason: "Synced less than a minute ago." });
  }

  const result = await runHubSpotSync({ trigger: "refresh", userId });
  return NextResponse.json(result, { status: result.status === "failed" ? 502 : 200 });
}

function isCron(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  const header = request.headers.get("authorization") ?? "";
  if (!secret || !header.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice("Bearer ".length).trim());
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
