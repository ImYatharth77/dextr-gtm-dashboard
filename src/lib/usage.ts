// Turns the database's usage numbers into what the Logs page shows: how full
// the database is, how fast it grows, when it fills up, and warnings. Pure,
// so the rules are unit-tested.

export type Usage = {
  db_bytes: number;
  limit_bytes: number;
  tables: { name: string; bytes: number; rows: number }[];
  snapshots: { day: string; db_bytes: number }[];
  activities: { total: number; last_30_days: number; bytes: number };
  associations_bytes: number;
  calls: { total: number; last_30_days: number; bytes: number };
};

/** Share of the Free Plan's database limit at which to warn, then alarm. */
export const WARN_AT = 0.7;
export const ALARM_AT = 0.9;
/** Daily snapshots needed before growth is measured rather than estimated. */
export const MIN_SNAPSHOT_DAYS = 14;

export type UsageSummary = {
  share: number;
  growthPerMonth: number; // bytes
  growthMeasured: boolean;
  monthsLeft: number | null; // null when not growing
  level: "ok" | "warn" | "alarm";
  warnings: string[];
};

const MB = 1024 * 1024;
export const mb = (bytes: number) => `${Math.round(bytes / MB)} MB`;

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

export function summarizeUsage(u: Usage): UsageSummary {
  const share = u.db_bytes / u.limit_bytes;

  // Measured: from the oldest to the newest daily snapshot, once they span long enough.
  const snaps = [...u.snapshots].sort((a, b) => a.day.localeCompare(b.day));
  const span = snaps.length >= 2 ? daysBetween(snaps[0].day, snaps[snaps.length - 1].day) : 0;
  let growthPerMonth: number;
  let growthMeasured = false;
  if (span >= MIN_SNAPSHOT_DAYS) {
    growthPerMonth = Math.max(0, ((snaps[snaps.length - 1].db_bytes - snaps[0].db_bytes) / span) * 30);
    growthMeasured = true;
  } else {
    // Estimated: last 30 days' new activities and calls, at their tables' bytes
    // per row (the links between records grow with activities).
    const actShare = u.activities.total ? u.activities.last_30_days / u.activities.total : 0;
    const callShare = u.calls.total ? u.calls.last_30_days / u.calls.total : 0;
    growthPerMonth = actShare * (u.activities.bytes + u.associations_bytes) + callShare * u.calls.bytes;
  }

  const left = u.limit_bytes - u.db_bytes;
  const monthsLeft = growthPerMonth > 0 ? Math.max(0, left / growthPerMonth) : null;
  const level = share >= ALARM_AT ? "alarm" : share >= WARN_AT ? "warn" : "ok";

  const warnings: string[] = [];
  if (share >= 1) warnings.push("The database is over the Free Plan's 500 MB, so Supabase has made it read-only and syncs can't save. Upgrade to Supabase Pro now.");
  else if (level === "alarm") warnings.push(`The database is ${Math.round(share * 100)}% full. Upgrade to Supabase Pro now; at 500 MB it turns read-only and syncs stop saving.`);
  else if (level === "warn") warnings.push(`The database is ${Math.round(share * 100)}% full. Plan the Supabase Pro upgrade ($25 a month, 8 GB).`);
  if (share < 1 && monthsLeft !== null && monthsLeft < 3) {
    warnings.push(`At the current pace the database fills up in about ${monthsLeft < 1 ? "less than a month" : `${Math.round(monthsLeft)} months`}.`);
  }
  return { share, growthPerMonth, growthMeasured, monthsLeft, level, warnings };
}
