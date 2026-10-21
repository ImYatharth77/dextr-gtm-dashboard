// When a lost deal comes back to reconnect. A Closed Lost deal with
// "Resurface after (days)" set in HubSpot resurfaces that many Pacific
// calendar days after it was lost, stays on the Activity screen for
// RECONNECT_WINDOW_DAYS, and is gone for good after that unless someone
// marked it reconnected. Pure, so the dates are unit-tested.

import { daysBetween } from "@/lib/forecast/engine";
import { pacificDateKey } from "@/lib/time/pacific";

/** How long a resurfaced deal waits on the Activity screen for someone to reconnect. */
export const RECONNECT_WINDOW_DAYS = 7;

export type ReconnectState = "upcoming" | "due" | "expired" | "reconnected";

export type Reconnect = {
  /** "Resurface after (days)" from HubSpot. */
  afterDays: number;
  /** The Pacific day the deal was lost, and the day it resurfaces. */
  lostOn: string;
  resurfaceOn: string;
  /** The last day it shows as due. */
  dueUntil: string;
  state: ReconnectState;
  /** Upcoming: days until it resurfaces. Due: days left to act, today included. */
  days: number;
  reconnected: { by: string | null; at: string } | null;
};

/** "YYYY-MM-DD" plus whole days. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function reconnectFor(o: { lostAt: string | null; resurfaceAfterDays: number | null; mark: { by: string | null; at: string } | null; now: Date }): Reconnect | null {
  if (!o.lostAt || !o.resurfaceAfterDays || o.resurfaceAfterDays < 1) return null;
  const lostOn = pacificDateKey(o.lostAt);
  const resurfaceOn = addDays(lostOn, o.resurfaceAfterDays);
  const dueUntil = addDays(resurfaceOn, RECONNECT_WINDOW_DAYS - 1);
  const today = pacificDateKey(o.now);
  const base = { afterDays: o.resurfaceAfterDays, lostOn, resurfaceOn, dueUntil, reconnected: o.mark };
  if (o.mark) return { ...base, state: "reconnected", days: 0 };
  if (today < resurfaceOn) return { ...base, state: "upcoming", days: daysBetween(today, resurfaceOn) };
  if (today <= dueUntil) return { ...base, state: "due", days: daysBetween(today, dueUntil) + 1 };
  return { ...base, state: "expired", days: 0 };
}
