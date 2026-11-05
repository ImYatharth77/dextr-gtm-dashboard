import { after, NextResponse, type NextRequest } from "next/server";
import { runCoaching } from "@/lib/coaching/run";
import { describeError, logEvent } from "@/lib/logs";
import { hasCronSecret } from "@/lib/sync/route-handler";

// Reading transcripts for every rep can take a couple of minutes.
export const maxDuration = 300;

// The daily call coaching job (lib/coaching/run.ts). Only Supabase's
// scheduler calls it, every 15 minutes, with "Authorization: Bearer
// <CRON_SECRET>". It answers 202 straight away and works afterwards.
// A body of {"day": "YYYY-MM-DD"} reruns that Pacific day, replacing its feedback.
export async function POST(request: NextRequest) {
  if (!hasCronSecret(request)) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  let day: string | undefined;
  try {
    const body = (await request.json()) as { day?: unknown };
    if (typeof body.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.day)) day = body.day;
  } catch {
    // No body: the usual scheduled call.
  }
  after(async () => {
    try {
      const result = await runCoaching({ day });
      if (result.collected.length || result.prepared) console.log("Call coaching:", JSON.stringify(result));
    } catch (err) {
      const { message, detail } = describeError(err);
      await logEvent({ level: "error", source: "coaching", message: `Call coaching crashed: ${message}`, path: "/api/coaching/run", detail });
    }
  });
  return NextResponse.json({ status: "started" }, { status: 202 });
}
