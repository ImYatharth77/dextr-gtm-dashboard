import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { readAll } from "@/lib/read-all";
import { createAdminClient } from "@/lib/supabase/admin";

// The shared data every screen reads, cached for everyone for up to 15
// minutes so switching tabs doesn't re-read the database each time.
//
// - Stored in Vercel's shared cache ("use cache: remote"), so every server
//   instance sees the same copy. Locally it lives in memory.
// - Read with the secret key, because a cache shared by everyone can't run as
//   one person. Nothing here checks who is asking: only call these through
//   lib/data/base.ts, which checks the visitor has a dashboard profile first.
// - Each sync marks the SYNCED data out of date (lib/sync/route-handler.ts),
//   and saving Settings or a Pushed / inactive mark clears SETTINGS, so
//   changes show straight away; the 15 minutes is only the fallback.

/** HubSpot and Aircall data, refreshed by each sync. */
export const SYNCED = "gtm-synced";
/** Settings, the team roster, Pushed / inactive marks and the CS checklist, changed in the dashboard. */
export const SETTINGS = "gtm-settings";

// Fresh for 15 minutes (a sync's interval); never kept past an hour.
const LIFE = { stale: 300, revalidate: 900, expire: 3600 };

type Tag = typeof SYNCED | typeof SETTINGS;

/** Every row of a table, optionally where each column equals a value. */
export async function cachedRows<T>(tag: Tag, table: string, columns: string, orderBy: string[], where: [string, string | number | boolean][] = []): Promise<T[]> {
  "use cache: remote";
  cacheLife(LIFE);
  cacheTag(tag);
  return readAll<T>(createAdminClient(), table, columns, orderBy, where);
}

/** A database function's result (one request, so under 1,000 rows). */
export async function cachedRpc<T>(tag: Tag, fn: string, args: Record<string, string | number | boolean | null> = {}): Promise<T[]> {
  "use cache: remote";
  cacheLife(LIFE);
  cacheTag(tag);
  const { data, error } = await createAdminClient().rpc(fn, args);
  if (error) throw new Error(`Couldn't read ${fn}: ${error.message}`);
  return (data ?? []) as T[];
}

/** A database function that returns one JSON value (not rows). */
export async function cachedRpcValue<T>(tag: Tag, fn: string, args: Record<string, string | number | boolean | null | (string | number)[]> = {}): Promise<T> {
  "use cache: remote";
  cacheLife(LIFE);
  cacheTag(tag);
  const { data, error } = await createAdminClient().rpc(fn, args);
  if (error) throw new Error(`Couldn't read ${fn}: ${error.message}`);
  return data as T;
}

/** Every row a database function returns, page by page, ordered by a unique column. */
export async function cachedRpcAll<T>(tag: Tag, fn: string, orderBy: string): Promise<T[]> {
  "use cache: remote";
  cacheLife(LIFE);
  cacheTag(tag);
  const db = createAdminClient();
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.rpc(fn).order(orderBy).range(from, from + 999);
    if (error) throw new Error(`Couldn't read ${fn}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}

/** One saved setting's value, or null if it was never saved. */
export async function cachedSetting(key: string): Promise<unknown> {
  "use cache: remote";
  cacheLife(LIFE);
  cacheTag(SETTINGS);
  const { data, error } = await createAdminClient().from("app_settings").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(`Couldn't read ${key} settings: ${error.message}`);
  return data?.value ?? null;
}

/** Whether any Aircall call has synced yet. */
export async function cachedAircallConnected(): Promise<boolean> {
  "use cache: remote";
  cacheLife(LIFE);
  cacheTag(SYNCED);
  const { data, error } = await createAdminClient().from("aircall_calls").select("id").limit(1);
  if (error) throw new Error(`Couldn't read Aircall calls: ${error.message}`);
  return (data ?? []).length > 0;
}

/** Owners of the outbound HubSpot calls between two instants (a day: a few hundred at most). */
export async function cachedHubSpotCallOwners(startIso: string, endIso: string): Promise<(number | null)[]> {
  "use cache: remote";
  cacheLife(LIFE);
  cacheTag(SYNCED);
  const { data, error } = await createAdminClient()
    .from("hubspot_activities")
    .select("owner_id")
    .eq("type", "call")
    .eq("direction", "OUTBOUND")
    .eq("archived", false)
    .is("duplicate_of", null)
    .gte("occurred_at", startIso)
    .lt("occurred_at", endIso)
    .limit(5000);
  if (error) throw new Error(`Couldn't read HubSpot calls: ${error.message}`);
  return (data ?? []).map((r) => r.owner_id as number | null);
}

/** Each deal's company name (the first company linked to it), as [dealId, name] pairs. */
export async function cachedDealCompanies(): Promise<[number, string][]> {
  "use cache: remote";
  cacheLife(LIFE);
  cacheTag(SYNCED);
  const db = createAdminClient();
  const links = await readAll<{ from_id: number; to_id: number }>(db, "hubspot_associations", "from_id, to_id", ["from_id", "to_id"], [["from_type", "deal"], ["to_type", "company"]]);
  const ids = [...new Set(links.map((l) => l.to_id))];
  const names = new Map<number, string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from("hubspot_companies").select("id, name").in("id", ids.slice(i, i + 200)).eq("archived", false);
    if (error) throw new Error(`Couldn't read companies: ${error.message}`);
    for (const c of data ?? []) if (c.name) names.set(c.id as number, c.name as string);
  }
  const out = new Map<number, string>();
  for (const l of links) if (!out.has(l.from_id) && names.has(l.to_id)) out.set(l.from_id, names.get(l.to_id)!);
  return [...out.entries()];
}
