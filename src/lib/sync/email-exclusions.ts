// Owners whose emails the dashboard never keeps, for privacy: their emails are
// not copied from HubSpot, and any copy already saved (with its links) is
// deleted the next time the sync sees it. HubSpot itself is not changed.
// The list is the email_exclusions setting (app_settings):
//   { "owner_ids": [166889552], "note": "…" }
// Sajid Shariff's were erased on 2026-12-08 after he turned off his Gmail sync.

export const EMAIL_EXCLUSIONS_KEY = "email_exclusions";

/** The excluded owner ids from the setting; anything malformed is skipped. */
export function excludedOwners(value: unknown): Set<number> {
  const list = (value as { owner_ids?: unknown } | null | undefined)?.owner_ids;
  if (!Array.isArray(list)) return new Set();
  return new Set(list.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0));
}

/** Splits email rows into those to keep and the ids of those to drop. */
export function splitExcluded<T extends { id: number; owner_id: number | null }>(rows: T[], excluded: Set<number>): { keep: T[]; drop: number[] } {
  if (!excluded.size) return { keep: rows, drop: [] };
  const keep: T[] = [];
  const drop: number[] = [];
  for (const r of rows) {
    if (r.owner_id !== null && excluded.has(r.owner_id)) drop.push(r.id);
    else keep.push(r);
  }
  return { keep, drop };
}
