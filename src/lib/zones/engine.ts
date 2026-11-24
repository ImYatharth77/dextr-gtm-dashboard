// ACV zones: each rep's won ACV for a calendar quarter against their own
// quarterly target. Pure functions, unit-tested in engine.test.ts.
//
// - Quarters are calendar quarters (Q4 = Oct to Dec), dates in US Pacific.
// - A month's target is the rep's own target in the sales plan (Settings →
//   Targets, from the financial model). The quarterly target adds up the
//   months that have one, so a rep who starts mid-quarter gets a partial
//   target, and only deals won in those months count.
// - Won ACV follows the forecast: Closed Won deals by the date they last
//   entered Closed Won, ACV = Amount x 12 (the assumed fee when blank).
// - The current quarter compares quarter-to-date won ACV with the full
//   quarter's target, so everyone starts low and climbs.

import { daysBetween, type Member } from "@/lib/forecast/engine";
import { sellerTarget, type SalesPlan } from "@/lib/targets/plan";
import { ZONE_STARTS } from "./config";

export type Quarter = {
  /** "2026-Q4" */
  key: string;
  year: number;
  q: 1 | 2 | 3 | 4;
  /** "2026-10", "2026-11", "2026-12" */
  months: [string, string, string];
  /** First and last day, "2026-10-01" and "2026-12-31". */
  start: string;
  end: string;
};

const pad = (n: number) => String(n).padStart(2, "0");

/** The calendar quarter a Pacific date ("2026-10-23") falls in. */
export function quarterOf(dateKey: string): Quarter {
  const year = Number(dateKey.slice(0, 4));
  const q = (Math.floor((Number(dateKey.slice(5, 7)) - 1) / 3) + 1) as Quarter["q"];
  const first = (q - 1) * 3 + 1;
  const months = [0, 1, 2].map((i) => `${year}-${pad(first + i)}`) as Quarter["months"];
  const lastDay = new Date(Date.UTC(year, first + 2, 0)).getUTCDate();
  return { key: `${year}-Q${q}`, year, q, months, start: `${months[0]}-01`, end: `${months[2]}-${pad(lastDay)}` };
}

/** The quarter before this one. */
export function previousQuarter(quarter: Quarter): Quarter {
  return quarter.q === 1 ? quarterOf(`${quarter.year - 1}-10-01`) : quarterOf(`${quarter.year}-${pad((quarter.q - 2) * 3 + 1)}-01`);
}

/** Zone 1 to 4 for an attainment (0.5 = 50%). */
export function zoneFor(attainment: number): 1 | 2 | 3 | 4 {
  return (1 + ZONE_STARTS.filter((s) => attainment >= s).length) as 1 | 2 | 3 | 4;
}

/** A won deal, as the zones read it. */
export type WonDeal = { id: number; ownerId: number | null; acv: number; closedOn: string | null };

export type RepQuarter = {
  quarter: Quarter;
  /** Each month's target, or null when the rep has none that month. */
  monthTargets: (number | null)[];
  /** Won ACV in each month, whether or not it has a target. */
  monthActuals: number[];
  /** Sum of the months that have a target; null when none do. */
  target: number | null;
  /** Won ACV in the months that have a target. */
  actual: number;
  deals: number;
  attainment: number | null;
  zone: 1 | 2 | 3 | 4 | null;
  /** True when the rep has no target for any month of the quarter. */
  targetMissing: boolean;
};

export function repQuarter(member: Member, won: WonDeal[], quarter: Quarter, plan: SalesPlan): RepQuarter {
  const monthTargets = quarter.months.map((m) => sellerTarget(plan, member.ownerId, m));
  const counted = new Set(quarter.months.filter((_, i) => monthTargets[i] !== null));
  const owned = won.filter((d) => d.ownerId === member.ownerId && d.closedOn);
  const monthActuals = quarter.months.map((m) => owned.filter((d) => d.closedOn!.startsWith(m)).reduce((s, d) => s + d.acv, 0));
  const mine = owned.filter((d) => counted.has(d.closedOn!.slice(0, 7)));
  const target = counted.size ? monthTargets.reduce<number>((s, t) => s + (t ?? 0), 0) : null;
  const actual = mine.reduce((s, d) => s + d.acv, 0);
  const attainment = target ? actual / target : null;
  return { quarter, monthTargets, monthActuals, target, actual, deals: mine.length, attainment, zone: attainment === null ? null : zoneFor(attainment), targetMissing: target === null };
}

/** Days left in the quarter after `today` (0 on its last day). */
export function daysLeft(quarter: Quarter, today: string): number {
  return Math.max(0, daysBetween(today, quarter.end));
}

/** The quarter after this one. */
export function nextQuarter(quarter: Quarter): Quarter {
  return quarter.q === 4 ? quarterOf(`${quarter.year + 1}-01-01`) : quarterOf(`${quarter.year}-${pad(quarter.q * 3 + 1)}-01`);
}

/** A quarter from its key ("2027-Q1"), or null when the text isn't one. */
export function parseQuarter(key: string | null | undefined): Quarter | null {
  const m = /^(\d{4})-Q([1-4])$/.exec(key ?? "");
  return m ? quarterOf(`${m[1]}-${pad((Number(m[2]) - 1) * 3 + 1)}-01`) : null;
}

/** Q1 to Q4 of a year. */
export function quartersOfYear(year: number): Quarter[] {
  return ["01", "04", "07", "10"].map((m) => quarterOf(`${year}-${m}-01`));
}

/**
 * The first quarter worth showing: the earliest in which anyone has a
 * target, or `today`'s when nobody does yet.
 */
export function firstQuarter(members: Member[], today: string): Quarter {
  const starts = members.map((m) => m.rampStartMonth).filter((d): d is string => !!d).map((d) => quarterOf(d.slice(0, 10)));
  return starts.reduce((a, b) => (b.key < a.key ? b : a), quarterOf(today));
}
