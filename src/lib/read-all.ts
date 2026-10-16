import type { SupabaseClient } from "@supabase/supabase-js";

// Supabase returns at most 1,000 rows per request, whatever range is asked
// for. This reads every row, page by page, optionally where each
// `column = value`. `orderBy` must identify rows uniquely, or pages can skip
// or repeat rows.
export async function readAll<T>(
  db: SupabaseClient,
  table: string,
  columns: string,
  orderBy: string[],
  where: [column: string, value: string | number | boolean][] = [],
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from(table).select(columns);
    for (const [col, val] of where) q = q.eq(col, val);
    for (const col of orderBy) q = q.order(col);
    const { data, error } = await q.range(from, from + 999);
    if (error) throw new Error(`Couldn't read ${table}: ${error.message}`);
    out.push(...(data as T[]));
    if (!data || data.length < 1000) return out;
  }
}
