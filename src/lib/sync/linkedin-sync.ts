import "server-only";
import { accountOwner, chatRecipient, chatsToRead, personRow, sentMessageRow, type MessageRow } from "@/lib/linkedin/rules";
import { applyOwnerRules, DbLinkedinStore, MISSING_TABLE } from "@/lib/linkedin/store";
import { createAdminClient } from "@/lib/supabase/admin";
import { UnipileClient, UnipileError, type UnipileAccount, type UnipileChat } from "@/lib/unipile/client";
import { unipileConfig } from "@/lib/unipile/config";
import { linkedinDue, linkedinFinishedCursor, linkedinStart } from "./cursor";
import { beginRun, finishRun, readSyncState, writeCursor } from "./db";
import type { SyncResult, SyncTrigger } from "./hubspot-sync";

// The LinkedIn backstop, every 15 minutes at :11 (supabase/migrations/
// 20261210000000_linkedin.sql). Unipile's webhook saves messages as they're
// sent; this fills gaps the webhook missed. Unipile allows 100 requests a day
// per LinkedIn account and endpoint, so each account is read about once an
// hour (cursor.ts), with at most a few chats' messages per read. It also
// keeps the account list and owner rules up to date. Stops new work at 240
// seconds, like the other jobs.

const BUDGET_MS = 240_000;
const CHAT_PAGES = 2; // 50 chats a page
const MESSAGE_READS = 3; // chats whose messages are read, per account per run
const RUNNING = new Set(["running", "ok", "connected", "partial", "degraded", ""]);

export async function runLinkedinSync(opts: { trigger: SyncTrigger; userId?: string | null }): Promise<SyncResult> {
  const cfg = unipileConfig();
  if (!cfg) return { status: "skipped", reason: "LinkedIn isn't configured: UNIPILE_API_KEY is not set." };

  const db = createAdminClient();
  const probe = await db.from("unipile_accounts").select("account_id").limit(1);
  if (probe.error) {
    if (MISSING_TABLE.has(probe.error.code)) return { status: "skipped", reason: "LinkedIn tables are missing: run supabase/migrations/20261210000000_linkedin.sql." };
    throw new Error(`Couldn't read LinkedIn accounts: ${probe.error.message}`);
  }

  const runId = await beginRun(db, "linkedin", opts.trigger, opts.userId ?? null);
  if (runId === null) return { status: "skipped", reason: "A LinkedIn sync is already running." };

  const startedAt = Date.now();
  const deadline = startedAt + BUDGET_MS;
  const client = new UnipileClient(cfg.baseUrl, cfg.apiKey);
  const store = new DbLinkedinStore(db);
  const counts: Record<string, number> = { accounts: 0, accounts_read: 0, chats: 0, messages: 0, people: 0, moved: 0, deleted: 0 };
  let status: "success" | "partial" | "failed" = "success";
  let errorMessage: string | undefined;

  try {
    const accounts = await client.linkedinAccounts();
    counts.accounts = accounts.length;
    for (const a of accounts) {
      await store.saveAccount({ account_id: a.id, name: a.name ?? null, status: a.status ?? null, provider_user_id: a.user_id ?? null, connected_at: a.created_at ?? null });
    }

    // Rows follow each account's owner; nothing is kept for excluded or unmapped accounts.
    const rules = await store.ownerRules();
    const tidy = await applyOwnerRules(db, [...rules.accounts.keys()], (id) => accountOwner(id, rules));
    counts.moved = tidy.moved;
    counts.deleted = tidy.deleted;

    for (const a of accounts) {
      const owner = accountOwner(a.id, rules);
      if (owner === null || !RUNNING.has((a.status ?? "").toLowerCase())) continue;
      const state = await readSyncState(db, "linkedin", a.id);
      if (!linkedinDue(state.savedAt, Date.now())) continue;
      if (Date.now() > deadline) {
        status = "partial";
        break;
      }
      counts.accounts_read++;
      const since = linkedinStart(state.cursor, startedAt);
      const done = await readAccount(client, db, store, a, owner, since, deadline, counts);
      // Saved either way, so the account waits its hour; a read cut short by time resumes from the same place.
      await writeCursor(db, "linkedin", a.id, done ? linkedinFinishedCursor(startedAt) : since);
      if (!done) status = "partial";
    }
  } catch (err) {
    if (err instanceof UnipileError && err.rateLimited) {
      status = "partial";
      errorMessage = "Unipile's LinkedIn limit was reached; the next run carries on.";
    } else {
      status = "failed";
      errorMessage = err instanceof Error ? err.message : String(err);
      console.error("LinkedIn sync failed:", err);
    }
  }

  counts.unipile_requests = client.requestCount;
  await finishRun(db, runId, status, counts, errorMessage);
  return { status, runId, counts, error: errorMessage };
}

/**
 * One account: its chats since the cursor, their recipients, and messages for
 * the chats the webhook may have missed. Returns false only when time ran out.
 * Chats over the cap are counted (chats_skipped), not carried over: the
 * webhook is the main source, and a held-back cursor would never catch up.
 */
async function readAccount(
  client: UnipileClient,
  db: ReturnType<typeof createAdminClient>,
  store: DbLinkedinStore,
  a: UnipileAccount,
  owner: number,
  since: Date,
  deadline: number,
  counts: Record<string, number>,
): Promise<boolean> {
  const chats: UnipileChat[] = [];
  for (let page = 0; page < CHAT_PAGES; page++) {
    const r = await client.chats(a.id, since, page * 50);
    chats.push(...r.chats);
    if (!r.more) break;
  }
  counts.chats += chats.length;

  // Recipients come with the chat list: no extra requests.
  for (const c of chats) {
    const person = personRow(chatRecipient(c, [a.user_id]));
    if (person) {
      await store.saveChatPerson(a.id, c.id, person);
      counts.people++;
    }
  }

  // The newest message already saved per chat, so chats the webhook covered aren't read again.
  const savedUpTo = new Map<string, number>();
  if (chats.length) {
    const { data, error } = await db.from("linkedin_messages").select("chat_id, sent_at").eq("account_id", a.id).in("chat_id", chats.map((c) => c.id).slice(0, 200)).gte("sent_at", since.toISOString());
    if (error) throw new Error(`Couldn't read saved LinkedIn messages: ${error.message}`);
    for (const m of data ?? []) savedUpTo.set(m.chat_id, Math.max(savedUpTo.get(m.chat_id) ?? 0, Date.parse(m.sent_at)));
  }
  const { read, left } = chatsToRead(chats, savedUpTo, since, MESSAGE_READS);
  counts.chats_skipped = (counts.chats_skipped ?? 0) + left;

  for (const c of read) {
    if (Date.now() > deadline) return false;
    const { messages } = await client.messages(a.id, c.id, since);
    const rows = messages.map((m) => sentMessageRow(m, a.id, owner, c.id)).filter((r): r is MessageRow => r !== null);
    counts.messages += await store.saveMessages(rows);
  }
  return true;
}
