// Pure helpers that turn dashboard data into the compact shapes the chat
// assistant reads. No database access, so every rule is unit-tested
// (shape.test.ts); lib/chat/tools.ts does the reading.

import type { ActivityDeal } from "@/lib/activity/load";
import type { TimelineItem } from "@/lib/activity/account";
import { FLAG_LABELS, type Flag } from "@/lib/activity/rigor";
import { activityLine, tidyTitle } from "@/lib/activity/text";
import { CALL_OUTCOMES, callLength } from "@/lib/hubspot/dispositions";
import { duration } from "@/lib/format";
import { formatPacificDateTime } from "@/lib/time/pacific";

/** Lower case, accents and punctuation removed, so "Harbor Inn & Spa" matches "harbor inn spa". */
export function normalize(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** True when every word of the query appears in the text (in any order). */
export function nameMatches(text: string | null | undefined, query: string): boolean {
  const words = normalize(query).split(" ").filter(Boolean);
  if (!words.length) return true;
  const hay = ` ${normalize(text)} `;
  return words.every((w) => hay.includes(w));
}

/**
 * The owner names a query means: an exact full name wins, then a first
 * name or any part ("Divya", "arora"). Empty when nothing matches.
 */
export function matchOwners(names: string[], query: string): string[] {
  const q = normalize(query);
  if (!q) return [];
  const exact = names.filter((n) => normalize(n) === q);
  if (exact.length) return exact;
  return names.filter((n) => nameMatches(n, q));
}

export type DealFilters = {
  query?: string;
  owner?: string;
  stage?: string;
  status?: "open" | "won" | "lost" | "all";
  warning?: string;
  untouchedOverDays?: number;
  /** "missing": no Amount in HubSpot, at any stage; "set": has one. */
  amount?: "missing" | "set";
  sort?: "acv" | "last_touch" | "name" | "days_in_stage";
  limit?: number;
};

export type DealSummary = {
  id: number;
  name: string;
  company: string | null;
  stage: string;
  owner: string;
  acv: number | null;
  timing: string | null;
  days_in_stage: number | null;
  days_since_touch: number | null;
  last_activity: string | null;
  next_step: string | null;
  warnings: string[];
  link: string;
};

const MAX_DEALS = 40;

/** Deals matching the filters, sorted and cut to the limit, with the total before cutting. */
export type DealMatches = {
  total: number;
  /** ACV of every matching deal that has an amount, and how many have none. */
  total_acv: number;
  without_amount: number;
  /** Matching deals per owner, most first: counted here so the assistant never counts a list itself. */
  by_owner: { owner: string; deals: number }[];
  shown: DealSummary[];
  owners_matched: string[] | null;
};

export function filterDeals(deals: ActivityDeal[], f: DealFilters, companyOf: Map<number, string>): DealMatches {
  const owners = f.owner ? matchOwners([...new Set(deals.map((d) => d.owner))], f.owner) : null;
  const warningKey = f.warning ? (Object.entries(FLAG_LABELS).find(([k, label]) => normalize(label) === normalize(f.warning) || k === f.warning)?.[0] as Flag | undefined) : undefined;
  const status = f.status ?? "open";
  const rows = deals.filter((d) => {
    if (status === "open" && !d.open) return false;
    if (status === "won" && d.stage !== "closed_won") return false;
    if (status === "lost" && d.stage !== "closed_lost") return false;
    if (owners && !owners.includes(d.owner)) return false;
    if (f.stage && normalize(d.stageLabel) !== normalize(f.stage) && d.stage !== f.stage) return false;
    if (f.warning && (!warningKey || !d.flags.includes(warningKey))) return false;
    if (f.amount === "missing" && d.acv !== null) return false;
    if (f.amount === "set" && d.acv === null) return false;
    if (f.untouchedOverDays !== undefined && d.daysSinceTouch !== null && d.daysSinceTouch <= f.untouchedOverDays) return false;
    if (f.query && !nameMatches(d.name, f.query) && !nameMatches(companyOf.get(d.id), f.query)) return false;
    return true;
  });
  const never = Number.MAX_SAFE_INTEGER;
  const sorters: Record<NonNullable<DealFilters["sort"]>, (a: ActivityDeal, b: ActivityDeal) => number> = {
    acv: (a, b) => (b.acv ?? -1) - (a.acv ?? -1),
    last_touch: (a, b) => (b.daysSinceTouch ?? never) - (a.daysSinceTouch ?? never),
    name: (a, b) => a.name.localeCompare(b.name),
    days_in_stage: (a, b) => (b.daysInStage ?? -1) - (a.daysInStage ?? -1),
  };
  rows.sort((a, b) => sorters[f.sort ?? "acv"](a, b) || a.name.localeCompare(b.name));
  const limit = Math.max(1, Math.min(MAX_DEALS, f.limit ?? 15));
  const perOwner = new Map<string, number>();
  for (const d of rows) perOwner.set(d.owner, (perOwner.get(d.owner) ?? 0) + 1);
  return {
    total: rows.length,
    total_acv: rows.reduce((s, d) => s + (d.acv ?? 0), 0),
    without_amount: rows.filter((d) => d.acv === null).length,
    by_owner: [...perOwner.entries()].map(([owner, n]) => ({ owner, deals: n })).sort((a, b) => b.deals - a.deals || a.owner.localeCompare(b.owner)),
    shown: rows.slice(0, limit).map((d) => dealSummary(d, companyOf.get(d.id) ?? null)),
    owners_matched: owners,
  };
}

export function dealSummary(d: ActivityDeal, company: string | null): DealSummary {
  const last = d.lastTouch;
  return {
    id: d.id,
    name: d.name,
    company: company && company !== d.name ? company : null,
    stage: d.stageLabel,
    owner: d.owner,
    acv: d.acv,
    timing: d.timingLabel,
    days_in_stage: d.daysInStage,
    days_since_touch: d.daysSinceTouch,
    last_activity: last ? `${activityLine(last)}${last.ownerName ? `, ${last.ownerName}` : ""}, ${formatPacificDateTime(last.at)} PT` : null,
    next_step: d.nextStepLabel,
    warnings: d.flags.map((f) => FLAG_LABELS[f]),
    link: `/accounts?deal=${d.id}`,
  };
}

export type TimelineEntry = { when: string; what: string; by: string | null; note?: string; upcoming?: true };

/**
 * The latest entries of a deal's history, one line each, with a short excerpt
 * of any body. Meetings and tasks booked for later are marked upcoming, so
 * they read as plans rather than things that happened.
 */
export function timelineDigest(items: TimelineItem[], limit = 15, now: Date = new Date()): TimelineEntry[] {
  return items.slice(0, limit).map((t) => {
    let what: string;
    if (t.kind === "stage") what = `Stage: ${t.fromStage ? `${t.fromStage} → ` : ""}${t.toStage ?? ""}`;
    else if (t.kind === "call") {
      const outcome = t.details.disposition ? CALL_OUTCOMES[t.details.disposition] : undefined;
      what = ["Call", t.direction?.toLowerCase(), outcome?.toLowerCase(), callLength(t.durationMs)].filter(Boolean).join(", ");
    } else what = activityLine({ type: t.kind, title: t.title });
    const body = (t.body ?? "").replace(/\s+/g, " ").trim();
    const entry: TimelineEntry = { when: `${formatPacificDateTime(t.at)} PT`, what, by: t.who };
    if (Date.parse(t.at) > now.getTime()) entry.upcoming = true;
    if (body && normalize(body) !== normalize(tidyTitle(t.title))) entry.note = body.length > 280 ? `${body.slice(0, 279)}…` : body;
    return entry;
  });
}

export type RawPersonActivity = {
  totals: { calls: number; connected: number; talk_s: number; emails_sent: number; people_emailed: number; replies_received: number; people_replied: number; meetings_accepted: number; meetings: number };
  by_day: { day: string; calls: number; connected: number; talk_s: number; emails_sent: number; replies_received: number; meetings_accepted: number; meetings: number }[];
  replies: { at: string; subject: string | null; from: string[]; deal: { id: number; name: string } | null }[];
  emails_sent: { at: string; subject: string | null; to: string[]; deal: { id: number; name: string } | null }[];
  calls: { at: string; connected: boolean; talk_s: number; deal: { id: number; name: string } | null }[];
  meetings: { at: string; title: string | null; outcome: string | null; deal: { id: number; name: string } | null }[];
};

const dealLink = (d: { id: number; name: string } | null) => (d ? { name: d.name, link: `/accounts?deal=${d.id}` } : null);
const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });

/** One person's activity as the assistant reads it: Pacific times, talk time as on Home, deals as links. */
export function personActivityDigest(raw: RawPersonActivity) {
  return {
    totals: {
      calls_attempted: raw.totals.calls,
      connected: raw.totals.connected,
      talk_time: hoursMinutes(raw.totals.talk_s),
      emails_sent_outside_dextr: raw.totals.emails_sent,
      people_emailed: raw.totals.people_emailed,
      people_who_replied: raw.totals.people_replied,
      reply_emails: raw.totals.replies_received,
      meetings_accepted: raw.totals.meetings_accepted,
      meetings: raw.totals.meetings,
    },
    by_day: raw.by_day.map((d) => ({ day: dayLabel(d.day), calls_attempted: d.calls, connected: d.connected, talk_time: hoursMinutes(d.talk_s), emails_sent: d.emails_sent, reply_emails: d.replies_received, meetings_accepted: d.meetings_accepted, meetings: d.meetings })),
    emails_sent: raw.emails_sent.map((e) => ({ when: `${formatPacificDateTime(e.at)} PT`, subject: tidyTitle(e.subject) || null, to: e.to, deal: dealLink(e.deal) })),
    replies: (raw.replies ?? []).map((r) => ({ when: `${formatPacificDateTime(r.at)} PT`, from: r.from, subject: tidyTitle(r.subject) || null, deal: dealLink(r.deal) })),
    calls: raw.calls.map((c) => ({ when: `${formatPacificDateTime(c.at)} PT`, connected: c.connected, talk_time: c.connected ? hoursMinutes(c.talk_s) : null, deal: dealLink(c.deal) })),
    meetings: raw.meetings.map((m) => ({ when: `${formatPacificDateTime(m.at)} PT`, title: tidyTitle(m.title) || null, outcome: m.outcome?.toLowerCase().replace(/_/g, " ") ?? null, deal: dealLink(m.deal) })),
    lists_capped_at: { emails_sent: 40, replies: 30, calls: 40, meetings: 20 },
  };
}

/** Talk time exactly as Home shows it ("7h 20m", "14m 30s"), so the two always agree. */
export function hoursMinutes(seconds: number | null): string | null {
  return seconds === null ? null : duration(seconds);
}

/** A 0–1 rate as a percentage with one decimal, or null. */
export function pct(r: number | null): string | null {
  return r === null ? null : `${Math.round(r * 1000) / 10}%`;
}
