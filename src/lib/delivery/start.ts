import "server-only";
import { revalidateTag } from "next/cache";
import { ONBOARDING_PIPELINE, SALES_PIPELINE } from "@/lib/data/base";
import { SYNCED } from "@/lib/data/cached";
import { HubSpotClient, HubSpotError } from "@/lib/hubspot/client";
import { mapDeal, PROPERTIES } from "@/lib/hubspot/mappers";
import { createAdminClient } from "@/lib/supabase/admin";
import { firstStage, onboardingProperties, startProblem } from "./onboarding-deal";

// Starting onboarding from a won sales deal: create the onboarding deal in
// HubSpot, link it to the won deal and its company and contacts, then copy
// it into the dashboard so it's on the board now, not after the next sync.

export type StartResult = { id: number } | { error: string };

export async function startOnboarding(input: { saleId: number; ownerId: number; name: string }): Promise<StartResult> {
  const token = process.env.HUBSPOT_ACCESS_TOKEN?.trim();
  if (!token) return { error: "HUBSPOT_ACCESS_TOKEN is not set." };
  const db = createAdminClient();
  const name = input.name.trim();

  const [saleRes, ownersRes, stagesRes, linkedRes] = await Promise.all([
    db.from("hubspot_deals").select("id, name, pipeline_id, stage_id").eq("id", input.saleId).eq("archived", false).maybeSingle(),
    db.from("hubspot_owners").select("id").eq("active", true),
    db.from("hubspot_stages").select("id, pipeline_id, display_order, is_closed"),
    // Onboarding deals already linked to it, as of the last sync.
    db.from("hubspot_associations").select("from_id").eq("from_type", "deal").eq("to_type", "deal").eq("to_id", input.saleId),
  ]);
  for (const r of [saleRes, ownersRes, stagesRes, linkedRes]) if (r.error) return { error: `Couldn't read the dashboard's data: ${r.error.message}` };
  const problem = startProblem({ ...input, name }, new Set((ownersRes.data ?? []).map((o) => o.id as number)));
  if (problem) return { error: problem };
  const sale = saleRes.data;
  if (!sale || sale.pipeline_id !== SALES_PIPELINE || sale.stage_id !== "closedwon") return { error: "That deal isn't a won sales deal any more. Refresh the page." };
  const stageId = firstStage(stagesRes.data ?? []);
  if (!stageId) return { error: "Couldn't find the Onboarding Pipeline's first stage. Wait for the next sync and try again." };
  const linkedIds = (linkedRes.data ?? []).map((l) => l.from_id as number);
  if (linkedIds.length) {
    const { data } = await db.from("hubspot_deals").select("id").in("id", linkedIds).eq("pipeline_id", ONBOARDING_PIPELINE).eq("archived", false);
    if (data?.length) return { error: "This deal already has an onboarding deal." };
  }

  const hs = new HubSpotClient(token);
  try {
    // HubSpot's own links, which may be newer than the last sync: no second onboarding deal, and the latest company and contacts.
    const saleKey = String(input.saleId);
    const [dealLinks, companies, contacts] = await Promise.all([hs.associations("deals", "deals", [saleKey]), hs.associations("deals", "companies", [saleKey]), hs.associations("deals", "contacts", [saleKey])]);
    const linkedDeals = dealLinks.get(saleKey) ?? [];
    if (linkedDeals.length) {
      const existing = await hs.batchRead("deals", linkedDeals, ["pipeline"]);
      if (existing.some((d) => d.properties.pipeline === ONBOARDING_PIPELINE)) return { error: "This deal already has an onboarding deal in HubSpot. It shows here after the next sync." };
    }

    const created = await hs.create("deals", onboardingProperties({ name, ownerId: input.ownerId, stageId }));
    const companyIds = companies.get(saleKey) ?? [];
    const contactIds = contacts.get(saleKey) ?? [];
    try {
      await hs.associate("deals", "deals", [[created.id, saleKey]]);
      if (companyIds.length) await hs.associate("deals", "companies", companyIds.map((c) => [created.id, c]));
      if (contactIds.length) await hs.associate("deals", "contacts", contactIds.map((c) => [created.id, c]));
    } catch (err) {
      return { error: `Created the onboarding deal in HubSpot, but couldn't link it: ${err instanceof Error ? err.message : String(err)}. Link it to the won deal, company and contacts in HubSpot.` };
    }

    // Into the dashboard now; the next sync fills in anything else.
    const [full] = await hs.batchRead("deals", [created.id], PROPERTIES.deal);
    const now = new Date().toISOString();
    const id = Number(created.id);
    const save = await db.from("hubspot_deals").upsert({ ...mapDeal(full ?? created), synced_at: now }, { onConflict: "id" });
    if (!save.error) {
      const links = [
        { from_type: "deal", from_id: id, to_type: "deal", to_id: input.saleId },
        { from_type: "deal", from_id: input.saleId, to_type: "deal", to_id: id },
        ...companyIds.map((c) => ({ from_type: "deal", from_id: id, to_type: "company", to_id: Number(c) })),
        ...contactIds.map((c) => ({ from_type: "deal", from_id: id, to_type: "contact", to_id: Number(c) })),
      ];
      await db.from("hubspot_associations").upsert(links, { onConflict: "from_type,from_id,to_type,to_id", ignoreDuplicates: true });
      await db.from("hubspot_deal_stage_history").upsert({ deal_id: id, stage_id: stageId, entered_at: full?.properties.createdate ?? now }, { onConflict: "deal_id,entered_at,stage_id", ignoreDuplicates: true });
    }
    revalidateTag(SYNCED, { expire: 0 });
    return { id };
  } catch (err) {
    if (err instanceof HubSpotError && err.status === 403) return { error: "The dashboard's HubSpot key can't create deals yet. Add the crm.objects.deals.write scope to its private app in HubSpot (SETUP.md, step 7)." };
    return { error: `HubSpot didn't take it: ${err instanceof Error ? err.message : String(err)}` };
  }
}
