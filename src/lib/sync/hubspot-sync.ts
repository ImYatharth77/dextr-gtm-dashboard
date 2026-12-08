import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HubSpotClient, HubSpotError, type HubSpotObject } from "@/lib/hubspot/client";
import {
  ACTIVITY_TYPES,
  OBJECTS,
  PROPERTIES,
  mapActivity,
  mapCompany,
  mapContact,
  mapDeal,
  mapTicket,
  mergedIds,
  stageEntries,
  type ActivityType,
  type SyncedObject,
} from "@/lib/hubspot/mappers";
import { createAdminClient } from "@/lib/supabase/admin";
import { hubspotFinishedCursor, hubspotPageCursor } from "./cursor";
import { EMAIL_EXCLUSIONS_KEY, excludedOwners, splitExcluded } from "./email-exclusions";
import { mergeRows, OWNER_MERGES_KEY, readMerges, remapOwners, type OwnerMerges } from "./owner-merges";

/** Per-run rules for what's saved: merged owners, and owners whose emails aren't kept. */
type SaveRules = { merges: OwnerMerges; excludedEmailOwners: Set<number> };
import { beginRun, chunks, finishRun, readCursor, refreshCallMatches, upsert, writeCursor } from "./db";

export type SyncTrigger = "cron" | "manual" | "refresh";

export type SyncResult =
  | { status: "skipped"; reason: string }
  | { status: "success" | "partial" | "failed"; runId: number; counts: Record<string, number>; error?: string };

// Vercel stops a function at 300 seconds. Stop starting new work at 240 and
// save progress; the next run carries on from there.
const DEFAULT_BUDGET_MS = 240_000;

// Order matters: companies and contacts first, so deals, tickets and
// activities can link to them.
const SYNC_ORDER: SyncedObject[] = ["company", "contact", "deal", "ticket", ...ACTIVITY_TYPES];

const ASSOCIATIONS: Partial<Record<SyncedObject, SyncedObject[]>> = {
  contact: ["company"],
  // Deal to deal: an onboarding deal is linked to the sales deal it came from.
  deal: ["company", "contact", "deal"],
  // A ticket is added on the CS deal's Tickets card; it may also name the company and contact.
  ticket: ["deal", "company", "contact"],
  call: ["deal", "contact", "company"],
  email: ["deal", "contact", "company"],
  meeting: ["deal", "contact", "company"],
  note: ["deal", "contact", "company"],
  task: ["deal", "contact", "company"],
};

const TABLE: Record<SyncedObject, string> = {
  company: "hubspot_companies",
  contact: "hubspot_contacts",
  deal: "hubspot_deals",
  ticket: "hubspot_tickets",
  call: "hubspot_activities",
  email: "hubspot_activities",
  meeting: "hubspot_activities",
  note: "hubspot_activities",
  task: "hubspot_activities",
};

export async function runHubSpotSync(opts: {
  trigger: SyncTrigger;
  userId?: string | null;
  budgetMs?: number;
}): Promise<SyncResult> {
  const token = process.env.HUBSPOT_ACCESS_TOKEN?.trim();
  if (!token) return { status: "skipped", reason: "HUBSPOT_ACCESS_TOKEN is not set." };

  const db = createAdminClient();
  const runId = await beginRun(db, "hubspot", opts.trigger, opts.userId ?? null);
  if (runId === null) return { status: "skipped", reason: "A HubSpot sync is already running." };

  const startedAt = Date.now();
  const deadline = startedAt + (opts.budgetMs ?? DEFAULT_BUDGET_MS);
  const hs = new HubSpotClient(token);
  const counts: Record<string, number> = {};
  let status: "success" | "partial" | "failed" = "success";
  let errorMessage: string | undefined;

  try {
    const merges = await loadOwnerMerges(db);
    const rules: SaveRules = { merges, excludedEmailOwners: await loadEmailExclusions(db) };
    counts.owners = await syncOwners(hs, db, merges);
    counts.stages = await syncStages(hs, db);
    counts.ticket_stages = await syncTicketStages(hs, db);

    for (const object of SYNC_ORDER) {
      if (Date.now() > deadline) {
        status = "partial";
        break;
      }
      const done = await syncObject(hs, db, object, startedAt, deadline, counts, rules);
      if (!done) {
        status = "partial";
        break;
      }
    }

    if (status === "success") {
      const archived = await markArchived(hs, db, deadline);
      counts.archived = archived.count;
      if (!archived.finished) status = "partial";
    }
  } catch (err) {
    status = "failed";
    errorMessage = err instanceof HubSpotError || err instanceof Error ? err.message : String(err);
    console.error("HubSpot sync failed:", err);
  }

  counts.hubspot_requests = hs.requestCount;
  if (status !== "failed") {
    // New contacts, numbers or links can change where Aircall calls belong.
    const matched = await refreshCallMatches(db);
    if (matched !== null) counts.call_matches = matched;
  }
  await finishRun(db, runId, status, counts, errorMessage);

  return { status, runId, counts, error: errorMessage };
}

/** Old owners filed under another owner (lib/sync/owner-merges.ts), from the owner_merges setting. */
async function loadOwnerMerges(db: SupabaseClient): Promise<OwnerMerges> {
  const { data, error } = await db.from("app_settings").select("value").eq("key", OWNER_MERGES_KEY).maybeSingle();
  if (error) throw new Error(`Couldn't read owner merges: ${error.message}`);
  return readMerges(mergeRows(data?.value));
}

/** Owners whose emails aren't kept, from the email_exclusions setting. */
async function loadEmailExclusions(db: SupabaseClient): Promise<Set<number>> {
  const { data, error } = await db.from("app_settings").select("value").eq("key", EMAIL_EXCLUSIONS_KEY).maybeSingle();
  if (error) throw new Error(`Couldn't read email exclusions: ${error.message}`);
  return excludedOwners(data?.value);
}

/** Deletes saved emails and their links. */
async function dropEmails(db: SupabaseClient, emailIds: number[]) {
  for (const chunk of chunks(emailIds, 500)) {
    const links = await db.from("hubspot_associations").delete().eq("from_type", "email").in("from_id", chunk);
    if (links.error) throw new Error(`Couldn't delete excluded emails' links: ${links.error.message}`);
    const rows = await db.from("hubspot_activities").delete().eq("type", "email").in("id", chunk);
    if (rows.error) throw new Error(`Couldn't delete excluded emails: ${rows.error.message}`);
  }
}

async function syncOwners(hs: HubSpotClient, db: SupabaseClient, merges: OwnerMerges) {
  const owners = await hs.owners();
  // An owner listed as both active and archived: keep the active one.
  const byId = new Map<number, (typeof owners)[number]>();
  for (const o of owners) {
    const id = Number(o.id);
    if (!byId.has(id) || !o.archived) byId.set(id, o);
  }
  const rows = [...byId.entries()].map(([id, o]) => ({
    id,
    email: o.email?.toLowerCase() ?? null,
    first_name: o.firstName?.trim() || null,
    last_name: o.lastName?.trim() || null,
    user_id: o.userId ?? null,
    // A merged-away owner is never offered as a choice: its records are another owner's.
    active: !o.archived && !merges.has(id),
    synced_at: new Date().toISOString(),
  }));
  await upsert(db, "hubspot_owners", rows, "id");
  return rows.length;
}

async function syncStages(hs: HubSpotClient, db: SupabaseClient) {
  const pipelines = await hs.dealPipelines();
  const rows = pipelines.flatMap((p) =>
    p.stages.map((s) => ({
      id: s.id,
      pipeline_id: p.id,
      label: s.label,
      display_order: s.displayOrder,
      hubspot_probability: s.metadata?.probability !== undefined ? Number(s.metadata.probability) : null,
      is_closed: s.metadata?.isClosed === "true",
      synced_at: new Date().toISOString(),
    })),
  );
  await upsert(db, "hubspot_stages", rows, "id");
  // Stages deleted in HubSpot go too, so screens don't offer them.
  if (rows.length) {
    const { error } = await db.from("hubspot_stages").delete().not("id", "in", `(${rows.map((r) => r.id).join(",")})`);
    if (error) throw new Error(`Couldn't remove old stages from hubspot_stages: ${error.message}`);
  }
  return rows.length;
}

async function syncTicketStages(hs: HubSpotClient, db: SupabaseClient) {
  const pipelines = await hs.ticketPipelines();
  const rows = pipelines.flatMap((p) =>
    p.stages.map((s) => ({
      id: s.id,
      pipeline_id: p.id,
      label: s.label,
      display_order: s.displayOrder,
      // HubSpot calls a closed ticket status "CLOSED"; every other state is open.
      is_closed: s.metadata?.ticketState === "CLOSED",
      synced_at: new Date().toISOString(),
    })),
  );
  await upsert(db, "hubspot_ticket_stages", rows, "id");
  if (rows.length) {
    const { error } = await db.from("hubspot_ticket_stages").delete().not("id", "in", `(${rows.map((r) => `"${r.id}"`).join(",")})`);
    if (error) throw new Error(`Couldn't remove old statuses from hubspot_ticket_stages: ${error.message}`);
  }
  return rows.length;
}

/** Returns false if it stopped early because time ran out. */
async function syncObject(
  hs: HubSpotClient,
  db: SupabaseClient,
  object: SyncedObject,
  runStartedAt: number,
  deadline: number,
  counts: Record<string, number>,
  rules: SaveRules,
): Promise<boolean> {
  const { hubspot, modified } = OBJECTS[object];
  const since = await readCursor(db, "hubspot", object);
  let synced = 0;

  for await (const page of hs.searchModifiedSince(hubspot, modified, since, PROPERTIES[object])) {
    await savePage(hs, db, object, page, rules);
    synced += page.length;

    // Save progress in case time runs out (see hubspotPageCursor for why it's capped).
    const cursor = hubspotPageCursor(page.map((r) => r.properties[modified]), runStartedAt);
    if (cursor) await writeCursor(db, "hubspot", object, cursor);
    if (Date.now() > deadline) {
      counts[object] = synced;
      return false;
    }
  }

  // Finished: next time, start a little before this run began.
  await writeCursor(db, "hubspot", object, hubspotFinishedCursor(runStartedAt));
  counts[object] = synced;
  return true;
}

async function savePage(hs: HubSpotClient, db: SupabaseClient, object: SyncedObject, page: HubSpotObject[], rules: SaveRules) {
  const now = new Date().toISOString();
  let ids = page.map((r) => r.id);
  // Records of a merged-away owner are saved under the owner it was merged into.
  const own = <T extends object>(row: T) => ({ ...remapOwners(row, rules.merges), synced_at: now });

  if (object === "company") {
    await upsert(db, TABLE.company, page.map((r) => own(mapCompany(r))), "id");
  } else if (object === "contact") {
    await upsert(db, TABLE.contact, page.map((r) => own(mapContact(r))), "id");
  } else if (object === "ticket") {
    await upsert(db, TABLE.ticket, page.map((r) => own(mapTicket(r))), "id");
  } else if (object === "deal") {
    await upsert(db, TABLE.deal, page.map((r) => own(mapDeal(r))), "id");
    // Stage history isn't available from search, so read it separately.
    const withHistory = await hs.batchRead("deals", ids, ["dealstage"], ["dealstage"]);
    const entries = withHistory.flatMap((d) => stageEntries(d.id, d.propertiesWithHistory?.dealstage));
    // Delete and re-insert in one step, so no page ever sees a deal without its history.
    const { error } = await db.rpc("sync_replace_stage_history", { p_deal_ids: ids.map(Number), p_rows: entries });
    if (error) throw new Error(`Couldn't save stage history: ${error.message}`);
  } else {
    const type = object as ActivityType;
    const rows = page.map((r) => own(mapActivity(type, r)));
    if (type === "email") {
      // Emails of an excluded owner are never kept (lib/sync/email-exclusions.ts):
      // not saved, a copy already saved is deleted with its links, and their links aren't read.
      const { keep, drop } = splitExcluded(rows, rules.excludedEmailOwners);
      await upsert(db, TABLE.email, keep, "type,id");
      if (drop.length) await dropEmails(db, drop);
      ids = keep.map((r) => String(r.id));
    } else {
      await upsert(db, TABLE[type], rows, "type,id");
    }
  }

  if (object === "company" || object === "contact" || object === "deal") {
    await absorbMerged(db, object, page);
  }

  const targets = ASSOCIATIONS[object] ?? [];
  if (targets.length && ids.length) {
    const linkSets = await Promise.all(targets.map((t) => hs.associations(OBJECTS[object].hubspot, OBJECTS[t].hubspot, ids)));
    const rows = targets.flatMap((t, i) =>
      [...linkSets[i].entries()].flatMap(([fromId, toIds]) =>
        toIds.map((toId) => ({ from_type: object, from_id: Number(fromId), to_type: t, to_id: Number(toId) })),
      ),
    );
    // Replace this page's links in one step, so removed links disappear too.
    const { error } = await db.rpc("sync_replace_links", { p_from_type: object, p_from_ids: ids.map(Number), p_rows: rows });
    if (error) throw new Error(`Couldn't save ${object} links: ${error.message}`);
  }
}

// When HubSpot merges records, the absorbed ones vanish without showing up
// as deleted, and their links move to the survivor. The database does the
// same in one step (archive, move links, drop the old ones).
async function absorbMerged(db: SupabaseClient, object: "company" | "contact" | "deal", page: HubSpotObject[]) {
  const survivorOf: Record<string, number> = {};
  for (const r of page) for (const gone of mergedIds(r)) survivorOf[String(gone)] = Number(r.id);
  if (!Object.keys(survivorOf).length) return;
  const { error } = await db.rpc("sync_absorb_merged", { p_object: object, p_survivors: survivorOf });
  if (error) throw new Error(`Couldn't absorb merged ${object} records: ${error.message}`);
}

// Search never returns deleted records, so ask for them separately.
/** Stops at the deadline (the next run checks again), so a run never overruns. */
export async function markArchived(hs: HubSpotClient, db: SupabaseClient, deadline: number): Promise<{ count: number; finished: boolean }> {
  let total = 0;
  for (const object of SYNC_ORDER) {
    if (Date.now() > deadline) return { count: total, finished: false };
    const listed = await hs.listArchivedIds(OBJECTS[object].hubspot);
    // HubSpot can't list deleted meetings, so compare every live ID instead.
    // Deals are always compared too (one request for ~125 deals): a deal
    // that was permanently deleted never appears in the deleted list, and a
    // lingering deal would be counted in the pipeline and forecast.
    const fromComparison = listed === null || object === "deal" ? await deletedByComparison(hs, db, object) : [];
    const ids = [...new Set([...(listed ?? []), ...fromComparison])].map(Number);
    if (!ids.length) continue;
    for (const idChunk of chunks(ids, 500)) {
      let q = db.from(TABLE[object]).update({ archived: true }).in("id", idChunk).eq("archived", false);
      if (TABLE[object] === "hubspot_activities") q = q.eq("type", object);
      const { error } = await q;
      if (error) throw new Error(`Couldn't mark deleted ${object} records: ${error.message}`);
    }
    total += ids.length;
  }
  return { count: total, finished: true };
}

/** IDs in the copy that HubSpot no longer has. */
async function deletedByComparison(hs: HubSpotClient, db: SupabaseClient, object: SyncedObject): Promise<string[]> {
  const live = await hs.listAllIds(OBJECTS[object].hubspot, OBJECTS[object].modified);
  const gone: string[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from(TABLE[object]).select("id").eq("archived", false).order("id").range(from, from + 999);
    if (TABLE[object] === "hubspot_activities") q = q.eq("type", object);
    const { data, error } = await q;
    if (error) throw new Error(`Couldn't read ${object} IDs: ${error.message}`);
    for (const row of data) if (!live.has(String(row.id))) gone.push(String(row.id));
    if (data.length < 1000) return gone;
  }
}
