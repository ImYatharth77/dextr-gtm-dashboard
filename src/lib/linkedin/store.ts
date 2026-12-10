import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Role } from "@/lib/forecast/engine";
import { EMAIL_EXCLUSIONS_KEY, excludedOwners } from "@/lib/sync/email-exclusions";
import { mergeRows, OWNER_MERGES_KEY, readMerges } from "@/lib/sync/owner-merges";
import type { MessageRow, OwnerRules, PersonRow } from "./rules";

// Every database read and write for LinkedIn, with the secret key. The
// webhook and the backstop sync both go through this, behind LinkedinStore,
// so the webhook's tests can use an in-memory store.

/** Table missing: the LinkedIn migration hasn't been run. */
export const MISSING_TABLE = new Set(["42P01", "PGRST205"]);

export class NotSetUpError extends Error {
  constructor() {
    super("LinkedIn tables are missing: run supabase/migrations/20261210000000_linkedin.sql.");
    this.name = "NotSetUpError";
  }
}

function check(error: { code?: string; message: string } | null, what: string) {
  if (!error) return;
  if (error.code && MISSING_TABLE.has(error.code)) throw new NotSetUpError();
  throw new Error(`Couldn't ${what}: ${error.message}`);
}

export type AccountInfo = { account_id: string; name?: string | null; status?: string | null; provider_user_id?: string | null; connected_at?: string | null };

export interface LinkedinStore {
  ownerRules(): Promise<OwnerRules>;
  /** Saves new accounts and their details; an owner is only set when given. */
  saveAccount(a: AccountInfo, ownerId?: number | null): Promise<void>;
  /** Saves messages; one already saved (same id) is left as it is. Returns how many were new. */
  saveMessages(rows: MessageRow[]): Promise<number>;
  hasChatPerson(accountId: string, chatId: string): Promise<boolean>;
  saveChatPerson(accountId: string, chatId: string, person: PersonRow): Promise<void>;
  saveRelation(accountId: string, ownerId: number, person: PersonRow, connectedAt: string): Promise<void>;
}

export class DbLinkedinStore implements LinkedinStore {
  constructor(private readonly db: SupabaseClient) {}

  async ownerRules(): Promise<OwnerRules> {
    const [accounts, settings, team] = await Promise.all([
      this.db.from("unipile_accounts").select("account_id, owner_id"),
      this.db.from("app_settings").select("key, value").in("key", [OWNER_MERGES_KEY, EMAIL_EXCLUSIONS_KEY]),
      this.db.from("team_members").select("hubspot_owner_id, role"),
    ]);
    check(accounts.error, "read LinkedIn accounts");
    check(settings.error, "read owner settings");
    check(team.error, "read the team");
    const value = (key: string) => settings.data?.find((r) => r.key === key)?.value;
    return {
      accounts: new Map((accounts.data ?? []).map((a) => [String(a.account_id), a.owner_id === null ? null : Number(a.owner_id)])),
      merges: readMerges(mergeRows(value(OWNER_MERGES_KEY))),
      excluded: excludedOwners(value(EMAIL_EXCLUSIONS_KEY)),
      roles: new Map((team.data ?? []).map((t) => [Number(t.hubspot_owner_id), t.role as Role])),
    };
  }

  async saveAccount(a: AccountInfo, ownerId?: number | null) {
    const row: Record<string, unknown> = { account_id: a.account_id, updated_at: new Date().toISOString() };
    if (a.name !== undefined) row.name = a.name;
    if (a.status !== undefined) row.status = a.status;
    if (a.provider_user_id !== undefined) row.provider_user_id = a.provider_user_id;
    if (a.connected_at !== undefined) row.connected_at = a.connected_at;
    if (ownerId !== undefined) row.owner_id = ownerId;
    const { error } = await this.db.from("unipile_accounts").upsert(row, { onConflict: "account_id" });
    check(error, "save a LinkedIn account");
  }

  async saveMessages(rows: MessageRow[]) {
    if (!rows.length) return 0;
    const { data, error } = await this.db.from("linkedin_messages").upsert(rows, { onConflict: "id", ignoreDuplicates: true }).select("id");
    check(error, "save LinkedIn messages");
    return data?.length ?? 0;
  }

  async hasChatPerson(accountId: string, chatId: string) {
    const { data, error } = await this.db.from("linkedin_chats").select("person_id").eq("account_id", accountId).eq("chat_id", chatId).maybeSingle();
    check(error, "read a LinkedIn chat");
    return Boolean(data?.person_id);
  }

  async saveChatPerson(accountId: string, chatId: string, person: PersonRow) {
    const { error } = await this.db.from("linkedin_chats").upsert({ account_id: accountId, chat_id: chatId, ...person, updated_at: new Date().toISOString() }, { onConflict: "account_id,chat_id" });
    check(error, "save a LinkedIn chat");
  }

  async saveRelation(accountId: string, ownerId: number, person: PersonRow, connectedAt: string) {
    const { error } = await this.db
      .from("linkedin_relations")
      .upsert({ account_id: accountId, owner_id: ownerId, ...person, connected_at: connectedAt }, { onConflict: "account_id,person_id", ignoreDuplicates: true });
    check(error, "save a LinkedIn connection");
  }
}

/**
 * Brings saved rows in line with the rules. Each row belongs to its account,
 * so rows follow the account's owner (after owner merges); when nothing may
 * be kept for an account (excluded, removed, not a seller, unmapped), its
 * rows are deleted.
 */
export async function applyOwnerRules(db: SupabaseClient, accountIds: string[], ownerOf: (accountId: string) => number | null): Promise<{ moved: number; deleted: number }> {
  let moved = 0;
  let deleted = 0;
  for (const accountId of accountIds) {
    const owner = ownerOf(accountId);
    for (const table of ["linkedin_messages", "linkedin_relations"]) {
      if (owner === null) {
        const { count, error } = await db.from(table).delete({ count: "exact" }).eq("account_id", accountId);
        check(error, `remove ${table} that may not be kept`);
        deleted += count ?? 0;
      } else {
        const { count, error } = await db.from(table).update({ owner_id: owner }, { count: "exact" }).eq("account_id", accountId).neq("owner_id", owner);
        check(error, `move ${table} to the account's owner`);
        moved += count ?? 0;
      }
    }
    if (owner === null) {
      const { error } = await db.from("linkedin_chats").delete().eq("account_id", accountId);
      check(error, "remove LinkedIn chats that may not be kept");
    }
  }
  return { moved, deleted };
}
