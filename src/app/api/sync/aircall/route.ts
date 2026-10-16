import { runAircallSync } from "@/lib/sync/aircall-sync";
import { syncRoute } from "@/lib/sync/route-handler";

// Vercel's free plan allows up to 300 seconds per request.
export const maxDuration = 300;

export const POST = syncRoute("aircall", runAircallSync);
