import { NextResponse, type NextRequest } from "next/server";
import { mapCall, type AircallCall } from "@/lib/aircall/client";
import { upsert } from "@/lib/sync/db";
import { secretMatches } from "@/lib/sync/route-handler";
import { createAdminClient } from "@/lib/supabase/admin";

// Aircall calls this when a call event happens (set up in Aircall with the
// call.created, call.answered, call.hungup and call.ended events). Each
// payload carries the webhook's token, which must match AIRCALL_WEBHOOK_TOKEN.
// Aircall waits 5 seconds for a 2xx and retries failures for up to 12 hours,
// so saving the one call inline is fine.
export async function POST(request: NextRequest) {
  let payload: { event?: string; resource?: string; token?: string; data?: AircallCall };
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected JSON." }, { status: 400 });
  }

  if (!secretMatches(process.env.AIRCALL_WEBHOOK_TOKEN, payload.token)) {
    return NextResponse.json({ error: "Unknown webhook token." }, { status: 401 });
  }

  // Other resources (users, numbers, contacts) are acknowledged and ignored.
  if (payload.resource !== "call" || !payload.data?.id) {
    return NextResponse.json({ status: "ignored" });
  }

  await upsert(createAdminClient(), "aircall_calls", [{ ...mapCall(payload.data), synced_at: new Date().toISOString() }], "id");
  return NextResponse.json({ status: "saved", id: payload.data.id });
}
