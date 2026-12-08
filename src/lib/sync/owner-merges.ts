// One person with two HubSpot owners (an old and a new email address) is
// filed under one: each entry in the owner_merges setting (app_settings) says
// "records owned by this old owner belong to that one". The sync swaps the old
// id for the new one on every row it saves, and marks the old owner inactive
// so nobody can pick it. HubSpot itself is never changed. Rows already copied
// are moved once when a merge is added (supabase/migrations/20261208000000_owner_merges.sql).

/** The app_settings key: { merges: [{ from_owner_id, to_owner_id, note }] }. */
export const OWNER_MERGES_KEY = "owner_merges";

type MergeRow = { from_owner_id: number; to_owner_id: number };

/** The setting's entries; anything malformed is skipped. */
export function mergeRows(value: unknown): MergeRow[] {
  const list = (value as { merges?: unknown } | null | undefined)?.merges;
  if (!Array.isArray(list)) return [];
  return list
    .map((m) => ({ from_owner_id: Number((m as MergeRow)?.from_owner_id), to_owner_id: Number((m as MergeRow)?.to_owner_id) }))
    .filter((m) => Number.isSafeInteger(m.from_owner_id) && m.from_owner_id > 0 && Number.isSafeInteger(m.to_owner_id) && m.to_owner_id > 0);
}

/** Columns that hold a HubSpot owner id, on any synced table. */
export const OWNER_COLUMNS = ["owner_id", "delivery_owner_id", "closed_by_id"] as const;

export type OwnerMerges = Map<number, number>;

/** The row with every owner column moved from a merged-away owner to the one it was merged into. */
export function remapOwners<T extends object>(row: T, merges: OwnerMerges): T {
  if (!merges.size) return row;
  let out: T | null = null;
  for (const col of OWNER_COLUMNS) {
    const v = (row as Record<string, unknown>)[col];
    if (typeof v !== "number") continue;
    const to = merges.get(v);
    if (to === undefined) continue;
    out ??= { ...row };
    (out as Record<string, unknown>)[col] = to;
  }
  return out ?? row;
}

/** The merges from the table's rows; a chain (a → b → c) is followed to its end, and a loop is dropped. */
export function readMerges(rows: MergeRow[]): OwnerMerges {
  const direct = new Map(rows.map((r) => [Number(r.from_owner_id), Number(r.to_owner_id)]));
  const out: OwnerMerges = new Map();
  for (const from of direct.keys()) {
    let to = direct.get(from)!;
    const seen = new Set([from]);
    while (direct.has(to) && !seen.has(to)) {
      seen.add(to);
      to = direct.get(to)!;
    }
    if (to !== from) out.set(from, to);
  }
  return out;
}
