import "server-only";
import { dataCheckSentences, loadDataChecks } from "@/lib/data-checks";
import { requireSection } from "@/lib/auth";
import { readDeals, readStageHistory } from "@/lib/data/base";
import { cachedRpc, SYNCED } from "@/lib/data/cached";
import { loadForecastView } from "@/lib/forecast/load";
import { dateSpan, monthName } from "@/lib/format";
import { countByOwner, firstArrivals, stageEvents, sumCounts } from "@/lib/metrics/stage-entries";
import { loadOwnerDirectory } from "@/lib/owners";
import { loadLinkedin, type LinkedinState } from "@/lib/linkedin/load";
import type { LinkedinTable } from "@/lib/linkedin/rules";
import { loadFunnelBaselines } from "@/lib/settings-load";
import { customRange, pacificDateKey, periodRange, previousRange, type Range } from "@/lib/time/pacific";
import { emailRows, funnelRows, previousLabel, repRows, revenueRows, totals, type CallStats, type PeriodData, type PeriodKey, type RevenueRow } from "./build";

export type HomeData = {
  today: string;
  periods: Partial<Record<PeriodKey, PeriodData>>;
  custom: { from: string; to: string } | null;
  customInvalid: boolean;
  monthName: string;
  aircallConnected: boolean;
  dataCheck: string[];
  revenue: RevenueRow[];
  company: { target: number; closed: number; expected: number };
  /** The people Home leaves off the leaderboard, for its footnote. */
  offLeaderboard: string[];
  /** LinkedIn outreach (Unipile), per period; state says whether it's set up. */
  linkedin: { state: LinkedinState; tables: Partial<Record<PeriodKey, LinkedinTable>> };
};

/** Everything Home shows, for the given custom range (if any). */
export async function loadHome(now: Date, from?: string, to?: string): Promise<HomeData> {
  await requireSection("sales");
  const custom = customRange(from, to);
  const ranges: Partial<Record<PeriodKey, Range>> = { today: periodRange("today", now), week: periodRange("week", now), month: periodRange("month", now) };
  if (custom) ranges.custom = custom;
  const keys = Object.keys(ranges) as PeriodKey[];

  const [view, baselines, history, deals, directory, checks, linkedin] = await Promise.all([
    loadForecastView(now),
    loadFunnelBaselines(),
    readStageHistory(),
    readDeals(),
    loadOwnerDirectory(),
    loadDataChecks(now),
    loadLinkedin(ranges as Record<PeriodKey, Range>),
  ]);
  const { aircallConnected } = checks;
  const reps = [...view.owners.entries()]
    .filter(([, o]) => o.role === "rep")
    .map(([id]) => ({ ownerId: id, name: directory.get(id)?.name ?? `Owner ${id}`, email: directory.get(id)?.email ?? null }));
  // The email section also includes enterprise sellers, who aren't on the calling leaderboard.
  const emailPeople = [...view.owners.entries()]
    .filter(([, o]) => o.role === "rep" || o.role === "enterprise")
    .map(([id, o]) => ({ ownerId: id, name: directory.get(id)?.name ?? `Owner ${id}`, role: o.role as "rep" | "enterprise" }));
  const dealInfo = new Map(deals.map((d) => [d.id, { ownerId: d.owner_id, amountMonthly: d.amount }]));
  const first = firstArrivals(stageEvents(history));

  // Outbound calls, answered calls and talk time per Aircall user, added up in the database.
  async function callStats(range: Range): Promise<Map<string, CallStats> | null> {
    if (!aircallConnected) return null;
    const rows = await cachedRpc<{ user_email: string; calls: number; connected: number; talk_s: number }>(SYNCED, "aircall_call_stats", { p_start: range.start.toISOString(), p_end: range.end.toISOString() });
    return new Map(rows.map((r) => [r.user_email, { calls: Number(r.calls), connected: Number(r.connected), talk: Number(r.talk_s) }]));
  }

  const month = view.forecast.month;
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "America/Los_Angeles" }).format(now);
  const periods: Partial<Record<PeriodKey, PeriodData>> = {};
  await Promise.all(
    keys.map(async (key) => {
      const range = ranges[key]!;
      // Compared to the minute-rounded "now", so the earlier stretch's counts can come from the cache too.
      const prev = previousRange(key, range, new Date(Math.floor(now.getTime() / 300_000) * 300_000));
      const [calls, prevCalls, emailStats] = await Promise.all([
        callStats(range),
        callStats(prev),
        cachedRpc<{ owner_id: number; sent: number; people: number; replied: number; accepted: number }>(SYNCED, "email_stats", { p_start: range.start.toISOString(), p_end: range.end.toISOString() }),
      ]);
      const byOwner = countByOwner(first, dealInfo, range, view.settings.missingAmountMonthly);
      const prevByOwner = countByOwner(first, dealInfo, prev, view.settings.missingAmountMonthly);
      const rows = repRows(reps, byOwner, calls);
      const prevRows = repRows(reps, prevByOwner, prevCalls);
      const days = Math.round((range.end.getTime() - range.start.getTime()) / 86_400_000);
      periods[key] = {
        label: key === "today" ? "today" : key === "week" ? "this week" : key === "month" ? `${monthName(month)} to date` : dateSpan(from!, to!),
        totals: totals(rows, sumCounts(byOwner.values()), aircallConnected),
        previous: { label: previousLabel(key, weekday, days), totals: totals(prevRows, sumCounts(prevByOwner.values()), aircallConnected) },
        reps: rows,
        funnel: funnelRows(rows, aircallConnected, baselines),
        emails: emailRows(emailPeople, new Map(emailStats.map((e) => [Number(e.owner_id), { sent: Number(e.sent), people: Number(e.people), replied: Number(e.replied), accepted: Number(e.accepted) }]))),
      };
    }),
  );

  const f = view.forecast;
  const offLeaderboard = [...view.owners.entries()].filter(([, o]) => o.role === "enterprise").map(([id]) => directory.get(id)?.name ?? `Owner ${id}`);
  return {
    today: pacificDateKey(now),
    periods,
    custom: custom ? { from: from!, to: to! } : null,
    customInvalid: Boolean(from || to) && !custom,
    monthName: monthName(month),
    aircallConnected,
    dataCheck: dataCheckSentences(checks),
    revenue: revenueRows(f.members.map((m) => ({ ...m, name: directory.get(m.ownerId)?.name ?? m.name }))),
    company: { target: f.company.target, closed: f.company.closed, expected: f.company.expected },
    offLeaderboard,
    linkedin,
  };
}
