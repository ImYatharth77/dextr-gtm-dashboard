import "server-only";
import { requireSection } from "@/lib/auth";
import { cachedRpcValue, SYNCED } from "@/lib/data/cached";
import { loadOwnerDirectory } from "@/lib/owners";
import { SELLER_ROLES } from "@/lib/settings-form";
import { createClient } from "@/lib/supabase/server";
import { countsByPerson, FEED_PAGE_SIZE, feedLine, feedRange, type FeedLine, type FeedQuery, type FeedResult, type PersonCounts } from "./feed";

// GTM → Activity's data: the GTM team (everyone with a selling role in
// Settings → Team), and one page of what they did in the chosen range.
//
// The page is read from the shared 15-minute cache with the secret key, like
// the assistant's person_activity: requireSection("sales") below is the check.
// Reading it as the visitor made the database check every activity row, which
// took seconds for a month.

export type FeedPerson = { id: number; name: string };

export type FeedView =
  | { state: "error"; message: string; team: FeedPerson[] }
  | {
      state: "ready";
      team: FeedPerson[];
      lines: FeedLine[];
      total: number;
      pages: number;
      /** Counts for the whole range, every type, for the chosen people (and deal). */
      people: PersonCounts[];
      names: Record<number, string>;
      deal: { id: number; name: string } | null;
      range: { start: string; end: string };
    };

export async function loadFeed(q: FeedQuery, now: Date = new Date()): Promise<FeedView> {
  await requireSection("sales");
  const directory = await loadOwnerDirectory();
  const team = [...directory.values()]
    .filter((o) => o.role && SELLER_ROLES.includes(o.role))
    .map((o) => ({ id: o.id, name: o.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const range = feedRange(q, now);
  if ("error" in range) return { state: "error", message: range.error, team };

  // Only GTM people, whatever the address bar says.
  const teamIds = new Set(team.map((t) => t.id));
  const people = q.people.length ? q.people.filter((id) => teamIds.has(id)) : [...teamIds];
  // Only what has happened (a meeting later today hasn't yet), to the minute
  // so the cache can serve paging and filter changes within it.
  const end = Math.min(range.end.getTime(), Math.floor(now.getTime() / 60_000) * 60_000);
  const db = await createClient();
  const [data, dealRes] = await Promise.all([
    cachedRpcValue<FeedResult>(SYNCED, "gtm_activity", {
      p_owner_ids: [...people].sort((a, b) => a - b),
      p_start: range.start.toISOString(),
      p_end: new Date(end).toISOString(),
      p_types: q.types.length ? [...q.types].sort() : null,
      p_deal_id: q.deal,
      p_limit: FEED_PAGE_SIZE,
      p_offset: (q.page - 1) * FEED_PAGE_SIZE,
    }),
    q.deal ? db.from("hubspot_deals").select("id, name").eq("id", q.deal).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  if (dealRes.error) throw new Error(`Couldn't read the deal: ${dealRes.error.message}`);
  const names = new Map([...directory.values()].map((o) => [o.id, o.name]));
  return {
    state: "ready",
    team,
    lines: data.rows.map(feedLine),
    total: data.total,
    pages: Math.max(1, Math.ceil(data.total / FEED_PAGE_SIZE)),
    people: countsByPerson(data.counts, names),
    names: Object.fromEntries(names),
    deal: dealRes.data ? { id: dealRes.data.id, name: dealRes.data.name || `Deal ${dealRes.data.id}` } : q.deal ? { id: q.deal, name: `Deal ${q.deal}` } : null,
    range: { start: range.start.toISOString(), end: range.end.toISOString() },
  };
}
