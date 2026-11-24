import "server-only";
import { revalidateTag } from "next/cache";
import { CS_PIPELINE, ONBOARDING_PIPELINE } from "@/lib/data/base";
import { SYNCED } from "@/lib/data/cached";
import { HubSpotClient, HubSpotError } from "@/lib/hubspot/client";
import { mapDeal, PROPERTIES } from "@/lib/hubspot/mappers";
import { createAdminClient } from "@/lib/supabase/admin";
import { pacificDateKey } from "@/lib/time/pacific";
import { csProperties, csStartProblem, firstCsStage } from "./cs-deal";
import { HANDED_TO_CS_STAGE } from "./load";

// Starting Customer Success from an onboarding deal handed to CS: create the
// CS deal in HubSpot, link it to the onboarding deal and its company and
// contacts, then copy it into the dashboard so it's a customer now, not
// after the next sync. The counterpart of lib/delivery/start.ts.

export type StartCsResult = { id: number } | { error: string };

export async function startCustomerSuccess(input: { onboardingId: number; ownerId: number; name: string; liveSince: string }): Promise<StartCsResult> {
  const token = process.env.HUBSPOT_ACCESS_TOKEN?.trim();
  if (!token) return { error: "HUBSPOT_ACCESS_TOKEN is not set." };
  const db = createAdminClient();
  const name = input.name.trim();

  const [dealRes, ownersRes, stagesRes, linkedRes] = await Promise.all([
    db.from("hubspot_deals").select("id, pipeline_id, stage_id").eq("id", input.onboardingId).eq("archived", false).maybeSingle(),
    db.from("hubspot_owners").select("id").eq("active", true),
    db.from("hubspot_stages").select("id, pipeline_id, display_order, is_closed"),
    // Deals already linked to it, as of the last sync.
    db.from("hubspot_associations").select("to_id").eq("from_type", "deal").eq("from_id", input.onboardingId).eq("to_type", "deal"),
  ]);
  for (const r of [dealRes, ownersRes, stagesRes, linkedRes]) if (r.error) return { error: `Couldn't read the dashboard's data: ${r.error.message}` };
  const problem = csStartProblem({ ...input, name }, new Set((ownersRes.data ?? []).map((o) => o.id as number)), pacificDateKey(new Date()));
  if (problem) return { error: problem };
  const deal = dealRes.data;
  if (!deal || deal.pipeline_id !== ONBOARDING_PIPELINE || deal.stage_id !== HANDED_TO_CS_STAGE) return { error: "That onboarding deal isn't handed to CS any more. Refresh the page." };
  const stageId = firstCsStage(stagesRes.data ?? []);
  if (!stageId) return { error: "Couldn't find the CS Pipeline's first stage. Wait for the next sync and try again." };
  const linkedIds = (linkedRes.data ?? []).map((l) => l.to_id as number);
  if (linkedIds.length) {
    const { data } = await db.from("hubspot_deals").select("id").in("id", linkedIds).eq("pipeline_id", CS_PIPELINE).eq("archived", false);
    if (data?.length) return { error: "This onboarding deal already has a CS deal." };
  }

  const hs = new HubSpotClient(token);
  try {
    // HubSpot's own links, which may be newer than the last sync: no second CS deal, and the latest company and contacts.
    const key = String(input.onboardingId);
    const [dealLinks, companies, contacts] = await Promise.all([hs.associations("deals", "deals", [key]), hs.associations("deals", "companies", [key]), hs.associations("deals", "contacts", [key])]);
    const linkedDeals = dealLinks.get(key) ?? [];
    if (linkedDeals.length) {
      const existing = await hs.batchRead("deals", linkedDeals, ["pipeline"]);
      if (existing.some((d) => d.properties.pipeline === CS_PIPELINE)) return { error: "This onboarding deal already has a CS deal in HubSpot. It shows here after the next sync." };
    }

    const created = await hs.create("deals", csProperties({ name, ownerId: input.ownerId, stageId, liveSince: input.liveSince }));
    const companyIds = companies.get(key) ?? [];
    const contactIds = contacts.get(key) ?? [];
    try {
      await hs.associate("deals", "deals", [[created.id, key]]);
      if (companyIds.length) await hs.associate("deals", "companies", companyIds.map((c) => [created.id, c]));
      if (contactIds.length) await hs.associate("deals", "contacts", contactIds.map((c) => [created.id, c]));
    } catch (err) {
      return { error: `Created the CS deal in HubSpot, but couldn't link it: ${err instanceof Error ? err.message : String(err)}. Link it to the onboarding deal, company and contacts in HubSpot.` };
    }

    // Into the dashboard now; the next sync fills in anything else.
    const [full] = await hs.batchRead("deals", [created.id], PROPERTIES.deal);
    const now = new Date().toISOString();
    const id = Number(created.id);
    const save = await db.from("hubspot_deals").upsert({ ...mapDeal(full ?? created), synced_at: now }, { onConflict: "id" });
    if (!save.error) {
      const links = [
        { from_type: "deal", from_id: id, to_type: "deal", to_id: input.onboardingId },
        { from_type: "deal", from_id: input.onboardingId, to_type: "deal", to_id: id },
        ...companyIds.map((c) => ({ from_type: "deal", from_id: id, to_type: "company", to_id: Number(c) })),
        ...contactIds.map((c) => ({ from_type: "deal", from_id: id, to_type: "contact", to_id: Number(c) })),
      ];
      await db.from("hubspot_associations").upsert(links, { onConflict: "from_type,from_id,to_type,to_id", ignoreDuplicates: true });
      await db.from("hubspot_deal_stage_history").upsert({ deal_id: id, stage_id: stageId, entered_at: full?.properties.createdate ?? now }, { onConflict: "deal_id,entered_at,stage_id", ignoreDuplicates: true });
    }
    revalidateTag(SYNCED, { expire: 0 });
    return { id };
  } catch (err) {
    if (err instanceof HubSpotError && err.status === 403) return { error: "The dashboard's HubSpot key can't create deals. Add the crm.objects.deals.write scope to its private app in HubSpot (SETUP.md, step 7)." };
    return { error: `HubSpot didn't take it: ${err instanceof Error ? err.message : String(err)}` };
  }
}
