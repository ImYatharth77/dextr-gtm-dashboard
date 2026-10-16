import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HubSpotClient, HubSpotError, chunks, type HubSpotObject } from "@/lib/hubspot/client";
import {
  ACTIVITY_TYPES,
  OBJECTS,
  PROPERTIES,
  mapActivity,
  mapCompany,
  mapContact,
  mapDeal,
  mergedIds,
  stageEntries,
  type ActivityType,
  type SyncedObject,
} from "@/lib/hubspot/mappers";
import { createAdminClient } from "@/lib/supabase/admin";

export type SyncTrigger = "cron" | "manual" | "refresh";

export type SyncResult =
  | { status: "skipped"; reason: string }
  | { status: "success" | "partial" | "failed"; runId: number; counts: Record<string, number>; error?: string };

// Re-read changes from slightly before the last run, because HubSpot's
// search index can lag behind a record's real modified time.
const OVERLAP_MS = 10 * 60 * 1000;
// Vercel stops a function at 300 seconds. Stop starting new work at 240 and
// save progress; the next run carries on from there.
const DEFAULT_BUDGET_MS = 240_000;

// Order matters: companies and contacts first, so deals and activities can
// link to them.
const SYNC_ORDER: SyncedObject[] = ["company", "contact", "deal", ...ACTIVITY_TYPES];

const ASSOCIATIONS: Partial<Record<SyncedObject, SyncedObject[]>> = {
  contact: ["company"],
  deal: ["company", "contact"],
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
  const { data: runId, error: startError } = await db.rpc("begin_sync_run", {
    p_source: "hubspot",
    p_trigger: opts.trigger,
    p_user: opts.userId ?? null,
  });
  if (startError) throw new Error(`Couldn't start the sync: ${startError.message}`);
  if (runId === null) return { status: "skipped", reason: "A HubSpot sync is already running." };

  const startedAt = Date.now();
  const deadline = startedAt + (opts.budgetMs ?? DEFAULT_BUDGET_MS);
  const hs = new HubSpotClient(token);
  const counts: Record<string, number> = {};
  let status: "success" | "partial" | "failed" = "success";
  let errorMessage: string | undefined;

  try {
    counts.owners = await syncOwners(hs, db);
    counts.stages = await syncStages(hs, db);

    for (const object of SYNC_ORDER) {
      if (Date.now() > deadline) {
        status = "partial";
        break;
      }
      const done = await syncObject(hs, db, object, startedAt, deadline, counts);
      if (!done) {
        status = "partial";
        break;
      }
    }

    if (status === "success") {
      counts.archived = await markArchived(hs, db);
    }
  } catch (err) {
    status = "failed";
    errorMessage = err instanceof HubSpotError || err instanceof Error ? err.message : String(err);
    console.error("HubSpot sync failed:", err);
  }

  counts.hubspot_requests = hs.requestCount;
  const { error: finishError } = await db
    .from("sync_runs")
    .update({ status, finished_at: new Date().toISOString(), counts, error: errorMessage ?? null })
    .eq("id", runId);
  if (finishError) console.error("Couldn't record the end of the sync run:", finishError.message);

  return { status, runId, counts, error: errorMessage };
}

async function syncOwners(hs: HubSpotClient, db: SupabaseClient) {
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
    active: !o.archived,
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
): Promise<boolean> {
  const { hubspot, modified } = OBJECTS[object];
  const since = await readCursor(db, object);
  let synced = 0;

  for await (const page of hs.searchModifiedSince(hubspot, modified, since, PROPERTIES[object])) {
    await savePage(hs, db, object, page);
    synced += page.length;

    const lastModified = Math.max(...page.map((r) => Date.parse(r.properties[modified] ?? "")).filter(Number.isFinite));
    if (Number.isFinite(lastModified)) {
      // Save progress in case time runs out. Only recent changes need the
      // overlap; for a backlog the cursor must move forward, or a big import
      // with near-identical times would be re-read forever.
      await writeCursor(db, object, new Date(Math.min(lastModified, runStartedAt - OVERLAP_MS)));
    }
    if (Date.now() > deadline) {
      counts[object] = synced;
      return false;
    }
  }

  // Finished: next time, start a little before this run began.
  await writeCursor(db, object, new Date(runStartedAt - OVERLAP_MS));
  counts[object] = synced;
  return true;
}

async function savePage(hs: HubSpotClient, db: SupabaseClient, object: SyncedObject, page: HubSpotObject[]) {
  const now = new Date().toISOString();
  const ids = page.map((r) => r.id);

  if (object === "company") {
    await upsert(db, TABLE.company, page.map((r) => ({ ...mapCompany(r), synced_at: now })), "id");
  } else if (object === "contact") {
    await upsert(db, TABLE.contact, page.map((r) => ({ ...mapContact(r), synced_at: now })), "id");
  } else if (object === "deal") {
    await upsert(db, TABLE.deal, page.map((r) => ({ ...mapDeal(r), synced_at: now })), "id");
    // Stage history isn't available from search, so read it separately.
    const withHistory = await hs.batchRead("deals", ids, ["dealstage"], ["dealstage"]);
    const entries = withHistory.flatMap((d) => stageEntries(d.id, d.propertiesWithHistory?.dealstage));
    await deleteIn(db, "hubspot_deal_stage_history", "deal_id", ids.map(Number));
    await upsert(db, "hubspot_deal_stage_history", entries, "deal_id,entered_at,stage_id");
  } else {
    const type = object as ActivityType;
    await upsert(db, TABLE[type], page.map((r) => ({ ...mapActivity(type, r), synced_at: now })), "type,id");
  }

  if (object === "company" || object === "contact" || object === "deal") {
    await absorbMerged(db, object, page);
  }

  const targets = ASSOCIATIONS[object] ?? [];
  if (targets.length) {
    const linkSets = await Promise.all(targets.map((t) => hs.associations(OBJECTS[object].hubspot, OBJECTS[t].hubspot, ids)));
    const rows = targets.flatMap((t, i) =>
      [...linkSets[i].entries()].flatMap(([fromId, toIds]) =>
        toIds.map((toId) => ({ from_type: object, from_id: Number(fromId), to_type: t, to_id: Number(toId) })),
      ),
    );
    // Replace this page's links so removed links disappear too.
    for (const idChunk of chunks(ids.map(Number), 500)) {
      const { error } = await db.from("hubspot_associations").delete().eq("from_type", object).in("from_id", idChunk);
      if (error) throw new Error(`Couldn't clear old ${object} links: ${error.message}`);
    }
    await upsert(db, "hubspot_associations", rows, "from_type,from_id,to_type,to_id");
  }
}

// When HubSpot merges records, the absorbed ones vanish without showing up
// as deleted, and their links move to the survivor. Do the same in the copy.
async function absorbMerged(db: SupabaseClient, object: "company" | "contact" | "deal", page: HubSpotObject[]) {
  const survivorOf = new Map<number, number>();
  for (const r of page) for (const gone of mergedIds(r)) survivorOf.set(gone, Number(r.id));
  if (!survivorOf.size) return;
  const absorbed = [...survivorOf.keys()];

  for (const idChunk of chunks(absorbed, 500)) {
    const { error } = await db.from(TABLE[object]).update({ archived: true }).in("id", idChunk);
    if (error) throw new Error(`Couldn't mark merged ${object} records: ${error.message}`);

    // Links from other records (a call logged on the old contact) move to the survivor.
    const { data: inbound, error: readError } = await db
      .from("hubspot_associations")
      .select("from_type, from_id, to_type, to_id")
      .eq("to_type", object)
      .in("to_id", idChunk);
    if (readError) throw new Error(`Couldn't read links to merged ${object} records: ${readError.message}`);
    // Two absorbed records can point to the same survivor, so drop duplicates.
    const moved = [
      ...new Map(
        (inbound ?? []).map((a) => {
          const row = { ...a, to_id: survivorOf.get(a.to_id)! };
          return [`${row.from_type}:${row.from_id}:${row.to_type}:${row.to_id}`, row] as const;
        }),
      ).values(),
    ];
    await upsert(db, "hubspot_associations", moved, "from_type,from_id,to_type,to_id");
    const { error: delIn } = await db.from("hubspot_associations").delete().eq("to_type", object).in("to_id", idChunk);
    // The absorbed record's own links are replaced by the survivor's, which this page re-reads.
    const { error: delOut } = await db.from("hubspot_associations").delete().eq("from_type", object).in("from_id", idChunk);
    if (delIn || delOut) throw new Error(`Couldn't clear links of merged ${object} records: ${(delIn ?? delOut)!.message}`);
  }
}

// Search never returns deleted records, so ask for them separately.
async function markArchived(hs: HubSpotClient, db: SupabaseClient) {
  let total = 0;
  for (const object of SYNC_ORDER) {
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
  return total;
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

async function readCursor(db: SupabaseClient, object: SyncedObject): Promise<Date | null> {
  const { data, error } = await db
    .from("sync_state")
    .select("cursor_at")
    .eq("source", "hubspot")
    .eq("object", object)
    .maybeSingle();
  if (error) throw new Error(`Couldn't read sync progress: ${error.message}`);
  return data?.cursor_at ? new Date(data.cursor_at) : null;
}

async function writeCursor(db: SupabaseClient, object: SyncedObject, at: Date) {
  const { error } = await db
    .from("sync_state")
    .upsert({ source: "hubspot", object, cursor_at: at.toISOString(), updated_at: new Date().toISOString() }, { onConflict: "source,object" });
  if (error) throw new Error(`Couldn't save sync progress: ${error.message}`);
}

async function upsert(db: SupabaseClient, table: string, rows: object[], onConflict: string) {
  for (const chunk of chunks(rows, 500)) {
    const { error } = await db.from(table).upsert(chunk, { onConflict });
    if (error) throw new Error(`Couldn't save to ${table}: ${error.message}`);
  }
}

async function deleteIn(db: SupabaseClient, table: string, column: string, values: number[]) {
  for (const chunk of chunks(values, 500)) {
    const { error } = await db.from(table).delete().in(column, chunk);
    if (error) throw new Error(`Couldn't clear ${table}: ${error.message}`);
  }
}
