import "server-only";
import { cachedRpc, SYNCED } from "@/lib/data/cached";
import { loadOwnerDirectory } from "@/lib/owners";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Range } from "@/lib/time/pacific";
import { unipileConfig } from "@/lib/unipile/config";
import { accountOwner, linkedinTable, type LinkedinStats, type LinkedinTable } from "./rules";
import { DbLinkedinStore, NotSetUpError } from "./store";

// The GTM overview's LinkedIn table: one row per rep with a connected,
// tracked LinkedIn account, for each period the overview shows. Callers have
// already checked the visitor has the sales section.

export type LinkedinState = "not_configured" | "not_set_up" | "ready";

export async function loadLinkedin<K extends string>(ranges: Record<K, Range>): Promise<{ state: LinkedinState; tables: Partial<Record<K, LinkedinTable>> }> {
  if (!unipileConfig()) return { state: "not_configured", tables: {} };

  let rules;
  try {
    rules = await new DbLinkedinStore(createAdminClient()).ownerRules();
  } catch (err) {
    if (err instanceof NotSetUpError) return { state: "not_set_up", tables: {} };
    throw err;
  }
  const directory = await loadOwnerDirectory();
  const owners = new Set([...rules.accounts.keys()].map((id) => accountOwner(id, rules)).filter((o): o is number => o !== null));
  const people = [...owners].map((id) => ({ ownerId: id, name: directory.get(id)?.name ?? `Owner ${id}` }));

  const tables: Partial<Record<K, LinkedinTable>> = {};
  await Promise.all(
    (Object.keys(ranges) as K[]).map(async (key) => {
      const r = ranges[key];
      const rows = await cachedRpc<{ owner_id: number | null; dms: number; people: number; connections: number }>(SYNCED, "linkedin_stats", { p_start: r.start.toISOString(), p_end: r.end.toISOString() });
      const total = rows.find((x) => x.owner_id === null);
      const stats = new Map<number, LinkedinStats>(rows.filter((x) => x.owner_id !== null && owners.has(Number(x.owner_id))).map((x) => [Number(x.owner_id), { dms: Number(x.dms), people: Number(x.people), connections: Number(x.connections) }]));
      // Only tracked reps count toward the totals' messages and connections; people messaged comes from the database.
      tables[key] = linkedinTable(people, stats, Number(total?.people ?? 0));
    }),
  );
  return { state: "ready", tables };
}

/** Settings → LinkedIn: the accounts, who they belong to, and whether each is tracked. */
export async function loadLinkedinSettings(sellers: { id: number; name: string }[]) {
  const webhookPath = "/api/webhooks/unipile";
  if (!unipileConfig()) return { state: "not_configured" as const, webhookPath };
  const db = createAdminClient();
  const { data, error } = await db.from("unipile_accounts").select("account_id, name, status, owner_id, connected_at").order("name");
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return { state: "not_set_up" as const, webhookPath };
    throw new Error(`Couldn't read LinkedIn accounts: ${error.message}`);
  }
  const rules = await new DbLinkedinStore(db).ownerRules();
  return {
    state: "ready" as const,
    webhookPath,
    sellers,
    accounts: (data ?? []).map((a) => ({ accountId: String(a.account_id), name: a.name, status: a.status, ownerId: a.owner_id === null ? null : Number(a.owner_id), connectedAt: a.connected_at })),
    tracked: Object.fromEntries((data ?? []).map((a) => [String(a.account_id), accountOwner(String(a.account_id), rules) !== null])),
  };
}
