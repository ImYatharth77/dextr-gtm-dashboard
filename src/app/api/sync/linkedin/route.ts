import { runLinkedinSync } from "@/lib/sync/linkedin-sync";
import { syncRoute } from "@/lib/sync/route-handler";

// Vercel's free plan allows up to 300 seconds per request; the job stops new work at 240.
export const maxDuration = 300;

export const POST = syncRoute("linkedin", runLinkedinSync);
