import { TZDate } from "@date-fns/tz";
import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  format,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from "date-fns";

// Every date in the dashboard is US Pacific, whatever time zone the rep works
// in. Day, week and month boundaries are Pacific midnight. Daylight saving is
// handled by the time zone database, so a day can be 23 or 25 hours long.
export const PACIFIC = "America/Los_Angeles";

export type Period = "today" | "week" | "month";

/** A half-open range: start <= t < end. Both are real instants. */
export type Range = { start: Date; end: Date };

function inPacific(instant: Date | string | number): TZDate {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid date: ${String(instant)}`);
  return new TZDate(date.getTime(), PACIFIC);
}

/** The Pacific calendar date of an instant, as YYYY-MM-DD. */
export function pacificDateKey(instant: Date | string | number): string {
  return format(inPacific(instant), "yyyy-MM-dd");
}

/** The Pacific calendar month of an instant, as YYYY-MM. */
export function pacificMonthKey(instant: Date | string | number): string {
  return format(inPacific(instant), "yyyy-MM");
}

/** Pacific midnight at the start of a YYYY-MM-DD date, as an instant. */
export function pacificMidnight(dateKey: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) throw new Error(`Expected YYYY-MM-DD, got ${dateKey}`);
  const [, y, m, d] = match.map(Number);
  const date = new TZDate(y, m - 1, d, 0, 0, 0, 0, PACIFIC);
  if (pacificDateKey(date) !== dateKey) throw new Error(`Not a real date: ${dateKey}`);
  return new Date(date.getTime());
}

/**
 * The range for today, this week (Sunday to Saturday) or this month, in
 * Pacific time, containing `now`.
 */
export function periodRange(period: Period, now: Date = new Date()): Range {
  const local = inPacific(now);
  let start: TZDate;
  let end: TZDate;
  switch (period) {
    case "today":
      start = startOfDay(local);
      end = startOfDay(addDays(start, 1));
      break;
    case "week":
      start = startOfWeek(local, { weekStartsOn: 0 });
      end = startOfDay(addDays(start, 7));
      break;
    case "month":
      start = startOfMonth(local);
      end = startOfMonth(addMonths(start, 1));
      break;
  }
  return { start: new Date(start.getTime()), end: new Date(end.getTime()) };
}

/**
 * The same stretch one period earlier, for "vs last week" comparisons. Only
 * the part of the period that has happened is compared: on a Tuesday, this
 * week so far is set against last Sunday to last Tuesday at the same time.
 * Today compares with the same weekday last week. A custom range compares
 * with the same number of days just before it.
 */
export function previousRange(period: Period | "custom", range: Range, now: Date = new Date()): Range {
  const elapsed = Math.max(0, Math.min(now.getTime(), range.end.getTime()) - range.start.getTime());
  const start = inPacific(range.start);
  let prevStart: TZDate;
  switch (period) {
    case "today":
    case "week":
      prevStart = startOfDay(addDays(start, -7));
      break;
    case "month":
      prevStart = startOfMonth(addMonths(start, -1));
      break;
    case "custom": {
      const days = differenceInCalendarDays(inPacific(range.end), start);
      return { start: new Date(startOfDay(addDays(start, -days)).getTime()), end: range.start };
    }
  }
  // Never past the start of the current period (a 31st has no 31st last month).
  const end = Math.min(prevStart.getTime() + elapsed, range.start.getTime());
  return { start: new Date(prevStart.getTime()), end: new Date(end) };
}

/** The longest custom range Home will add up, in days. */
export const MAX_CUSTOM_DAYS = 366;

/**
 * A custom range of whole Pacific days, from the start of `from` to the end of
 * `to` (both YYYY-MM-DD, inclusive). Null when either date isn't real, `to` is
 * before `from`, or the range is longer than MAX_CUSTOM_DAYS.
 */
export function customRange(from: string | undefined, to: string | undefined): Range | null {
  if (!from || !to) return null;
  try {
    const start = pacificMidnight(from);
    const lastDay = pacificMidnight(to);
    if (lastDay.getTime() < start.getTime()) return null;
    const end = new Date(startOfDay(addDays(inPacific(lastDay), 1)).getTime());
    if (differenceInCalendarDays(inPacific(lastDay), inPacific(start)) + 1 > MAX_CUSTOM_DAYS) return null;
    return { start, end };
  } catch {
    return null;
  }
}

/**
 * Whole Pacific calendar days from `from` to `to`. Used for days in stage and
 * days since last touch: 11:59 PM to 12:01 AM the next day counts as 1.
 */
export function pacificDaysBetween(
  from: Date | string | number,
  to: Date | string | number = new Date(),
): number {
  return differenceInCalendarDays(inPacific(to), inPacific(from));
}

/** e.g. "6:42 AM PT, Fri Oct 16" */
export function formatPacificStamp(instant: Date | string | number): string {
  return `${format(inPacific(instant), "h:mm a")} PT, ${format(inPacific(instant), "EEE MMM d")}`;
}

/** e.g. "Oct 8, 4:12 PM" (Pacific), the format used in timelines. */
export function formatPacificDateTime(instant: Date | string | number): string {
  return format(inPacific(instant), "MMM d, h:mm a");
}

/**
 * Pacific midnight starting the window of the last `n` working days
 * (Monday to Friday), counting today if it's a working day.
 * On Monday with n = 3, that's the previous Wednesday.
 */
export function workingDaysWindowStart(n: number, now: Date = new Date()): Date {
  let day = startOfDay(inPacific(now));
  let counted = 0;
  for (;;) {
    const dow = day.getDay(); // 0 Sunday … 6 Saturday, in Pacific
    if (dow !== 0 && dow !== 6) counted++;
    if (counted === n) return new Date(day.getTime());
    day = startOfDay(addDays(day, -1));
  }
}
