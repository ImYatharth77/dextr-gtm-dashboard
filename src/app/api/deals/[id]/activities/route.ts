import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// A deal's recent activity, for the expandable rows on the Activity screen.
// Runs as the logged-in user, so row-level security applies.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const dealId = Number(id);
  if (!Number.isSafeInteger(dealId)) return NextResponse.json({ error: "Unknown deal." }, { status: 400 });

  const db = await createClient();
  const { data: claims } = await db.auth.getClaims();
  if (!claims?.claims?.sub) return NextResponse.json({ error: "Log in first." }, { status: 401 });

  const [activities, owners] = await Promise.all([
    db.rpc("deal_activities", { p_deal_id: dealId, p_limit: 25 }),
    db.from("team_members").select("hubspot_owner_id, display_name"),
  ]);
  if (activities.error) return NextResponse.json({ error: activities.error.message }, { status: 500 });
  const nameOf = new Map((owners.data ?? []).map((o) => [o.hubspot_owner_id as number, o.display_name as string]));

  type Row = { type: string; id: number; occurred_at: string | null; owner_id: number | null; title: string | null; body: string | null; direction: string | null; status: string | null; duration_ms: number | null; details: Record<string, unknown> };
  return NextResponse.json({
    activities: (activities.data as Row[]).map((a) => ({
      key: `${a.type}:${a.id}`,
      type: a.type,
      at: a.occurred_at,
      who: a.owner_id !== null ? (nameOf.get(a.owner_id) ?? null) : null,
      title: a.title,
      body: a.body ? a.body.slice(0, 6000) : null,
      direction: a.direction,
      status: a.status,
      durationMs: a.duration_ms,
      details: a.details,
    })),
  });
}
