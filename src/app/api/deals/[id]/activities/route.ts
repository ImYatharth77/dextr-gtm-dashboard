import { NextResponse, type NextRequest } from "next/server";
import { sectionsFor } from "@/lib/access";
import { loadOwnerDirectory } from "@/lib/owners";
import { createClient } from "@/lib/supabase/server";

// A deal's recent activity, for the expandable rows in Deals → Needs attention.
// Runs as the logged-in user, so row-level security applies.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const dealId = Number(id);
  if (!Number.isSafeInteger(dealId)) return NextResponse.json({ error: "Unknown deal." }, { status: 400 });

  const db = await createClient();
  const { data: claims } = await db.auth.getClaims();
  if (!claims?.claims?.sub) return NextResponse.json({ error: "Log in first." }, { status: 401 });
  const { data: me } = await db.from("profiles").select("role, sections").eq("id", claims.claims.sub).maybeSingle();
  if (!me || !sectionsFor(me).includes("sales")) return NextResponse.json({ error: "You don't have access to Sales." }, { status: 403 });

  const [activities, directory] = await Promise.all([db.rpc("deal_activities", { p_deal_id: dealId, p_limit: 25 }), loadOwnerDirectory()]);
  if (activities.error) return NextResponse.json({ error: activities.error.message }, { status: 500 });

  type Row = { type: string; id: number; occurred_at: string | null; owner_id: number | null; title: string | null; body: string | null; direction: string | null; status: string | null; duration_ms: number | null; details: Record<string, unknown> };
  return NextResponse.json({
    activities: (activities.data as Row[]).map((a) => ({
      key: `${a.type}:${a.id}`,
      type: a.type,
      at: a.occurred_at,
      who: a.owner_id !== null ? (directory.get(a.owner_id)?.name ?? null) : null,
      title: a.title,
      body: a.body ? a.body.slice(0, 6000) : null,
      direction: a.direction,
      status: a.status,
      durationMs: a.duration_ms,
      details: a.details,
    })),
  });
}
