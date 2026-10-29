"use server";

import { refresh, updateTag } from "next/cache";
import { requireSection, shortName } from "@/lib/auth";
import { SETTINGS } from "@/lib/data/cached";
import { createClient } from "@/lib/supabase/server";

export type OverrideResult = { error?: string; ok?: boolean };

// Marks a deal Pushed / inactive, or puts it back on the timing rules.
// The database only allows the deal's owner or an admin to do this; the
// write runs as the logged-in user so that rule is enforced there.
export async function setPushed(dealId: number, pushed: boolean): Promise<OverrideResult> {
  const me = await requireSection("sales");
  // Always refresh: it updates the forecast on screen, and returning without
  // it crashes Next.js 16.4 in dev mode (see settings/actions.ts).
  refresh();
  if (!Number.isSafeInteger(dealId)) return { error: "Unknown deal." };

  const db = await createClient();
  if (pushed) {
    const { error } = await db.from("deal_overrides").insert({ deal_id: dealId, set_by: me.id, set_by_name: shortName(me) });
    if (error) {
      if (error.code === "23505") return saved(); // already marked
      if (error.code === "42501") return { error: "Only the deal's owner or an admin can mark it Pushed / inactive." };
      return { error: `Couldn't save: ${error.message}` };
    }
  } else {
    const { data, error } = await db.from("deal_overrides").delete().eq("deal_id", dealId).select("deal_id");
    if (error) return { error: `Couldn't save: ${error.message}` };
    if (!data?.length) {
      const { data: still, error: checkError } = await db.from("deal_overrides").select("deal_id").eq("deal_id", dealId).maybeSingle();
      if (checkError) return { error: `Couldn't check the change was saved: ${checkError.message}` };
      if (still) return { error: "Only the deal's owner or an admin can change this." };
    }
  }
  return saved();
}

/** The forecast and lists read Pushed / inactive marks from the cache: clear it so the change shows now. */
function saved(): OverrideResult {
  updateTag(SETTINGS);
  return { ok: true };
}

// Marks a lost deal reconnected, so it leaves Needs attention. The loss
// it's for is read from the deal's stage history here, not taken from the
// browser. The database allows only the deal's owner or an admin, and fills
// in who and when itself.
export async function markReconnected(dealId: number): Promise<OverrideResult> {
  await requireSection("sales");
  refresh(); // see setPushed
  if (!Number.isSafeInteger(dealId)) return { error: "Unknown deal." };

  const db = await createClient();
  const { data: deal, error: dealError } = await db.from("hubspot_deals").select("stage_id").eq("id", dealId).eq("archived", false).maybeSingle();
  if (dealError) return { error: `Couldn't read the deal: ${dealError.message}` };
  if (deal?.stage_id !== "closedlost") return { error: "This deal isn't Closed Lost any more." };
  const { data: lost, error: lostError } = await db
    .from("hubspot_deal_stage_history")
    .select("entered_at")
    .eq("deal_id", dealId)
    .eq("stage_id", "closedlost")
    .order("entered_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (lostError) return { error: `Couldn't read when it was lost: ${lostError.message}` };
  if (!lost) return { error: "Couldn't find when this deal was lost." };

  const { error } = await db.from("deal_reconnects").insert({ deal_id: dealId, lost_at: lost.entered_at });
  if (error) {
    if (error.code === "23505") return saved(); // already marked
    if (error.code === "42501") return { error: "Only the deal's owner or an admin can mark it reconnected." };
    return { error: `Couldn't save: ${error.message}` };
  }
  return saved();
}
