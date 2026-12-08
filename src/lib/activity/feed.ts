// GTM → Activity: what the GTM team did, newest first. The database picks the
// rows (gtm_activity in supabase/functions.sql); this file reads the address
// bar, works out the Pacific date range, and turns rows into lines and counts.

import { addDays, differenceInCalendarDays } from "date-fns";
import { CALL_OUTCOMES, callLength } from "@/lib/hubspot/dispositions";
import { customRange, pacificDateKey, pacificMidnight, periodRange, type Range } from "@/lib/time/pacific";
import { tidyTitle } from "./text";

export const FEED_TYPES = ["call", "email", "meeting", "note", "task"] as const;
export type FeedType = (typeof FEED_TYPES)[number];

export const FEED_TYPE_LABELS: Record<FeedType, string> = { call: "Calls", email: "Emails", meeting: "Meetings", note: "Notes", task: "Tasks" };

export const FEED_RANGES = [
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["week", "This week"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
  ["custom", "Pick dates"],
] as const;
export type FeedRange = (typeof FEED_RANGES)[number][0];
export const DEFAULT_RANGE: FeedRange = "7d";

/** The longest range the feed lists, in days. */
export const MAX_FEED_DAYS = 31;
export const FEED_PAGE_SIZE = 50;

export type FeedQuery = {
  /** HubSpot owner ids; empty means the whole GTM team. */
  people: number[];
  /** Empty means every type. */
  types: FeedType[];
  range: FeedRange;
  /** YYYY-MM-DD, Pacific, inclusive; only for a custom range. */
  from: string | null;
  to: string | null;
  deal: number | null;
  page: number;
};

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const ids = (v: string) => v.split(",").map(Number).filter((n) => Number.isSafeInteger(n) && n > 0);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The feed's filters from the address bar; anything unreadable falls back to the default. */
export function readFeedQuery(p: Params): FeedQuery {
  const range = FEED_RANGES.find(([r]) => r === one(p.range))?.[0] ?? DEFAULT_RANGE;
  const types = one(p.type)
    .split(",")
    .filter((t): t is FeedType => (FEED_TYPES as readonly string[]).includes(t));
  const deal = Number(one(p.deal));
  const page = Number(one(p.page));
  const from = DATE.test(one(p.from)) ? one(p.from) : null;
  const to = DATE.test(one(p.to)) ? one(p.to) : null;
  return {
    people: [...new Set(ids(one(p.person)))],
    types: [...new Set(types)],
    range,
    from: range === "custom" ? from : null,
    to: range === "custom" ? to : null,
    deal: Number.isSafeInteger(deal) && deal > 0 ? deal : null,
    page: Number.isSafeInteger(page) && page > 1 ? page : 1,
  };
}

/** The address bar for a query; defaults are left out. */
export function feedHref(q: FeedQuery): string {
  const p = new URLSearchParams();
  if (q.people.length) p.set("person", q.people.join(","));
  if (q.types.length) p.set("type", q.types.join(","));
  if (q.range !== DEFAULT_RANGE) p.set("range", q.range);
  if (q.range === "custom" && q.from) p.set("from", q.from);
  if (q.range === "custom" && q.to) p.set("to", q.to);
  if (q.deal) p.set("deal", String(q.deal));
  if (q.page > 1) p.set("page", String(q.page));
  const s = p.toString();
  return s ? `/activity?${s}` : "/activity";
}

/**
 * The Pacific range a query covers (start <= t < end), or an error to show
 * when a custom range is missing, backwards or longer than MAX_FEED_DAYS.
 */
export function feedRange(q: Pick<FeedQuery, "range" | "from" | "to">, now: Date = new Date()): Range | { error: string } {
  const today = periodRange("today", now);
  switch (q.range) {
    case "today":
      return today;
    case "yesterday":
      return { start: pacificMidnight(pacificDateKey(addDays(today.start, -1).getTime() + 12 * 3_600_000)), end: today.start };
    case "week":
      return periodRange("week", now);
    case "7d":
    case "30d": {
      const days = q.range === "7d" ? 7 : 30;
      // Today and the days before it: noon keeps daylight saving from shifting the date.
      return { start: pacificMidnight(pacificDateKey(addDays(today.start, -(days - 1)).getTime() + 12 * 3_600_000)), end: today.end };
    }
    case "custom": {
      if (!q.from || !q.to) return { error: "Pick a start and an end date." };
      const r = customRange(q.from, q.to);
      if (!r) return { error: "The end date is before the start date, or a date isn't real." };
      if (differenceInCalendarDays(new Date(`${q.to}T12:00:00Z`), new Date(`${q.from}T12:00:00Z`)) + 1 > MAX_FEED_DAYS) return { error: `Pick ${MAX_FEED_DAYS} days or fewer.` };
      return r;
    }
  }
}

/** A row as gtm_activity returns it. */
export type FeedRow = {
  type: FeedType;
  /** Negative for an Aircall call HubSpot doesn't have. */
  id: number;
  at: string;
  owner_id: number | null;
  title: string | null;
  direction: string | null;
  status: string | null;
  duration_ms: number | null;
  disposition: string | null;
  due_at: string | null;
  snippet: string | null;
  /** Emails: outside addresses it went to (or came from). Aircall calls: the number. */
  people: (string | null)[] | null;
  source: "hubspot" | "aircall";
  deal: { id: number; name: string | null } | null;
};

export type FeedResult = { total: number; counts: { owner_id: number; type: FeedType; n: number }[]; rows: FeedRow[] };

export type FeedLine = {
  key: string;
  type: FeedType;
  at: string;
  ownerId: number | null;
  /** "Outbound call, connected, 6:12" or "Sent: Pricing follow-up". */
  what: string;
  /** Who it was with, or a note's opening words. */
  detail: string | null;
  inbound: boolean;
  dueAt: string | null;
  deal: { id: number; name: string } | null;
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One row as a line of the feed. */
export function feedLine(r: FeedRow): FeedLine {
  const inbound = r.direction === "INCOMING_EMAIL" || r.direction === "INBOUND";
  const people = (r.people ?? []).filter((x): x is string => !!x);
  let what: string;
  let detail: string | null = null;
  switch (r.type) {
    case "call": {
      const parts = [`${inbound ? "Inbound" : "Outbound"} call`];
      const outcome = r.disposition ? CALL_OUTCOMES[r.disposition] : undefined;
      if (outcome) parts.push(outcome.toLowerCase());
      const len = callLength(r.duration_ms);
      if (len) parts.push(len);
      what = parts.join(", ");
      const title = tidyTitle(r.title);
      detail = title || (r.source === "aircall" && people[0] ? people[0] : null);
      break;
    }
    case "email": {
      const subject = tidyTitle(r.title) || "(no subject)";
      what = `${inbound ? "Received" : "Sent"}: ${subject}`;
      detail = people.length ? `${inbound ? "From" : "To"} ${people.slice(0, 2).join(", ")}${people.length > 2 ? ` and ${people.length - 2} more` : ""}` : null;
      break;
    }
    case "meeting":
      what = `Meeting: ${tidyTitle(r.title) || "(no title)"}`;
      detail = r.status ? cap(r.status.toLowerCase().replace(/_/g, " ")) : null;
      break;
    case "note":
      what = "Note";
      detail = r.snippet?.trim() || null;
      break;
    case "task":
      what = `Task: ${tidyTitle(r.title) || "(no title)"}`;
      detail = r.status === "COMPLETED" ? "Done" : r.status ? cap(r.status.toLowerCase().replace(/_/g, " ")) : null;
      break;
  }
  return {
    key: `${r.source}:${r.type}:${r.id}`,
    type: r.type,
    at: r.at,
    ownerId: r.owner_id,
    what,
    detail,
    inbound,
    dueAt: r.type === "task" ? r.due_at : null,
    deal: r.deal ? { id: r.deal.id, name: r.deal.name || `Deal ${r.deal.id}` } : null,
  };
}

export type PersonCounts = { ownerId: number; name: string; total: number; byType: Record<FeedType, number> };

const zero = (): Record<FeedType, number> => ({ call: 0, email: 0, meeting: 0, note: 0, task: 0 });

/** Each person's counts by type for the range, busiest first; people with nothing are left out. */
export function countsByPerson(counts: FeedResult["counts"], names: Map<number, string>): PersonCounts[] {
  const by = new Map<number, PersonCounts>();
  for (const c of counts) {
    const p = by.get(c.owner_id) ?? { ownerId: c.owner_id, name: names.get(c.owner_id) ?? `Owner ${c.owner_id}`, total: 0, byType: zero() };
    p.byType[c.type] += c.n;
    p.total += c.n;
    by.set(c.owner_id, p);
  }
  return [...by.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}
