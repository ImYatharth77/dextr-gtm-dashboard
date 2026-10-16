// Number and date formatting shared by every screen, matching the mockups.

/** "$172,332". Rounds to whole dollars. */
export function money(n: number): string {
  const r = Math.round(n);
  return `${r < 0 ? "-" : ""}$${Math.abs(r).toLocaleString("en-US")}`;
}

/** "52%" of a whole, or "" when there's nothing to compare against. */
export function percentOf(part: number, whole: number | null | undefined): string {
  if (!whole) return "";
  return `${Math.round((part / whole) * 100)}%`;
}

/** A 0–1 rate as "25%"; one decimal place when it isn't whole ("33.3%"). */
export function rate(r: number): string {
  const p = Math.round(r * 1000) / 10;
  return `${Number.isInteger(p) ? p : p.toFixed(1)}%`;
}

/** "Sep 28" from a "YYYY-MM-DD" calendar date (no time zone shift). */
export function shortDate(date: string | null | undefined): string {
  if (!date) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) return "";
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1];
  return `${month} ${Number(m[3])}`;
}

/** "October" from "2026-10". */
export function monthName(month: string): string {
  const m = Number(month.slice(5, 7));
  return ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1];
}

/** "Oct 31" for the last day of a "YYYY-MM" month. */
export function monthEndLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${monthName(month).slice(0, 3)} ${last}`;
}

/** Seconds as "2h 05m", "14m 30s" or "45s". */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m) return `${m}m ${String(sec).padStart(2, "0")}s`;
  return `${sec}s`;
}

/** "Oct 1 – Oct 10, 2026", or one day "Oct 1, 2026", from YYYY-MM-DD dates. */
export function dateSpan(from: string, to: string): string {
  const year = (d: string) => d.slice(0, 4);
  if (from === to) return `${shortDate(from)}, ${year(from)}`;
  if (year(from) === year(to)) return `${shortDate(from)} – ${shortDate(to)}, ${year(to)}`;
  return `${shortDate(from)}, ${year(from)} – ${shortDate(to)}, ${year(to)}`;
}
