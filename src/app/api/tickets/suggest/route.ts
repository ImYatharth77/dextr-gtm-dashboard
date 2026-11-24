import { after, NextResponse, type NextRequest } from "next/server";
import { runTicketSuggestions } from "@/lib/customers/suggest";
import { describeError, logEvent } from "@/lib/logs";
import { hasCronSecret } from "@/lib/sync/route-handler";

// Asking Claude about a batch of emails can take a couple of minutes.
export const maxDuration = 300;

// The suggested-tickets job (lib/customers/suggest.ts). Only Supabase's
// scheduler calls it, every 15 minutes, with "Authorization: Bearer
// <CRON_SECRET>". It answers 202 straight away and works afterwards. Each run
// shows on the Logs page (source "tickets"). Suggestions aren't cached, so
// the Customer Success pages show new ones on the next view.
export async function POST(request: NextRequest) {
  if (!hasCronSecret(request)) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  after(async () => {
    try {
      const result = await runTicketSuggestions();
      if (result.status !== "skipped" && result.failed) {
        await logEvent({ level: "warn", source: "tickets", message: `Couldn't check ${result.failed} customer email${result.failed === 1 ? "" : "s"} for tickets; they're retried next run`, path: "/api/tickets/suggest", detail: result });
      }
    } catch (err) {
      const { message, detail } = describeError(err);
      await logEvent({ level: "error", source: "tickets", message: `Suggested tickets crashed: ${message}`, path: "/api/tickets/suggest", detail });
    }
  });
  return NextResponse.json({ status: "started" }, { status: 202 });
}
