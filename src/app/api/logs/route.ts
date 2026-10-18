import { NextResponse, type NextRequest } from "next/server";
import { logEvent } from "@/lib/logs";
import { createClient } from "@/lib/supabase/server";

// Browser errors from logged-in people, saved for the Logs page.
export async function POST(request: NextRequest) {
  const db = await createClient();
  const { data } = await db.auth.getClaims();
  const email = data?.claims?.email as string | undefined;
  if (!data?.claims?.sub) return new NextResponse(null, { status: 204 }); // logged out: ignore quietly

  const text = await request.text();
  if (text.length > 16_000) return new NextResponse(null, { status: 413 });
  let body: { message?: unknown; stack?: unknown; path?: unknown; digest?: unknown; kind?: unknown; userAgent?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  if (!str(body.message)) return new NextResponse(null, { status: 400 });

  await logEvent({
    level: "error",
    source: "browser",
    message: str(body.message)!,
    path: str(body.path),
    digest: str(body.digest),
    userEmail: email,
    detail: { kind: str(body.kind), stack: str(body.stack), userAgent: str(body.userAgent) },
  });
  return new NextResponse(null, { status: 204 });
}
