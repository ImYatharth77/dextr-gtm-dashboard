import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Browser errors from logged-in people, saved for the Logs page. The database
// function writes them as that person and limits each person to 20 a minute
// (and one copy of the same message per 10 minutes), so a script can't flood it.
export async function POST(request: NextRequest) {
  const text = await request.text();
  if (text.length > 8_000) return new NextResponse(null, { status: 413 });
  let body: { message?: unknown; stack?: unknown; path?: unknown; digest?: unknown; kind?: unknown; userAgent?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);
  const message = str(body.message, 1000);
  if (!message) return new NextResponse(null, { status: 400 });

  const db = await createClient();
  const { data } = await db.auth.getClaims();
  if (!data?.claims?.sub) return new NextResponse(null, { status: 204 }); // logged out: ignore quietly

  await db.rpc("log_browser_error", {
    p_message: message,
    p_path: str(body.path, 500) ?? null,
    p_digest: str(body.digest, 100) ?? null,
    p_detail: { kind: str(body.kind, 40), stack: str(body.stack, 3000), userAgent: str(body.userAgent, 300) },
  });
  return new NextResponse(null, { status: 204 });
}
