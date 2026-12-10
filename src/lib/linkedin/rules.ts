// LinkedIn outreach (Unipile): the rules, kept pure so they're unit-tested.
// The webhook (app/api/webhooks/unipile) and the backstop sync
// (lib/sync/linkedin-sync.ts) both save through these, so they agree on what
// counts. Only metadata is kept: never a message's text.

import { createHmac, timingSafeEqual } from "node:crypto";
import type { Role } from "@/lib/forecast/engine";
import type { UnipileChat, UnipileMessage, UnipileUser } from "@/lib/unipile/client";

/** Roles whose LinkedIn is tracked: the sellers. */
export const LINKEDIN_ROLES: readonly Role[] = ["rep", "enterprise", "leadership"];
/** Webhook calls older than this are refused (replays). */
export const SIGNATURE_TOLERANCE_SEC = 300;

// ---------- webhook signature ----------

export type SignatureCheck = { ok: true } | { ok: false; reason: string };

/**
 * Unipile signs each call: header `unipile-signature: t=<unix seconds>,v0=<hex>`,
 * where v0 is HMAC-SHA256 of "<t>.<raw body>" keyed with the endpoint's secret.
 */
export function verifySignature(header: string | null, rawBody: string, secret: string, nowSec: number, toleranceSec = SIGNATURE_TOLERANCE_SEC): SignatureCheck {
  if (!header) return { ok: false, reason: "No unipile-signature header." };
  const parts = new Map(
    header.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const;
    }),
  );
  const t = Number(parts.get("t"));
  const given = parts.get("v0") ?? "";
  if (!Number.isFinite(t) || !given) return { ok: false, reason: "Malformed signature header." };
  if (Math.abs(nowSec - t) > toleranceSec) return { ok: false, reason: "Signature is too old." };
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "Signature doesn't match." };
  return { ok: true };
}

/** The header value for a body, as Unipile would send it (tests and the local check script). */
export function signBody(rawBody: string, secret: string, t: number): string {
  return `t=${t},v0=${createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex")}`;
}

// ---------- whose account it is ----------

export type OwnerRules = {
  /** Unipile account id → the HubSpot owner it was mapped to in Settings (null: not mapped yet). */
  accounts: Map<string, number | null>;
  /** Old owner → new owner (lib/sync/owner-merges.ts). */
  merges: Map<number, number>;
  /** Owners whose data is never kept (the email_exclusions setting). */
  excluded: Set<number>;
  /** Each owner's role in Settings → Team. */
  roles: Map<number, Role>;
};

/**
 * The owner an account's LinkedIn activity is saved under, or null when
 * nothing may be kept: the account isn't mapped, or its owner is excluded,
 * removed, or not a seller.
 */
export function accountOwner(accountId: string, r: OwnerRules): number | null {
  const mapped = r.accounts.get(accountId);
  if (mapped == null) return null;
  const owner = r.merges.get(mapped) ?? mapped;
  if (r.excluded.has(owner) || r.excluded.has(mapped)) return null;
  const role = r.roles.get(owner);
  return role && LINKEDIN_ROLES.includes(role) ? owner : null;
}

/** The hosted-auth `state` for a rep's connect link, and back. */
export const stateFor = (ownerId: number) => `owner:${ownerId}`;
export function ownerFromState(state: unknown): number | null {
  const m = typeof state === "string" ? /^owner:(\d{1,18})$/.exec(state.trim()) : null;
  const id = m ? Number(m[1]) : NaN;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// ---------- messages and people ----------

const truthy = (v: unknown) => v === true || v === 1 || v === "true";

export type PersonRow = { person_id: string; person_name: string | null; person_url: string | null };

/** A LinkedIn person as the columns kept for them; null without any id. */
export function personRow(u: UnipileUser | null | undefined): PersonRow | null {
  if (!u) return null;
  const id = u.public_identifier || u.provider_id || u.id;
  if (!id) return null;
  const name = u.display_name || u.name || [u.first_name, u.last_name].filter(Boolean).join(" ") || null;
  const url = u.profile_url || u.public_profile_url || (u.public_identifier ? `https://www.linkedin.com/in/${u.public_identifier}` : null);
  return { person_id: String(id), person_name: name?.trim() || null, person_url: url };
}

/**
 * The other person in a 1:1 chat, or null for a group chat or when Unipile
 * didn't say. `selfIds` are the account's own ids, to skip in a list.
 */
export function chatRecipient(chat: UnipileChat, selfIds: (string | null | undefined)[] = []): UnipileUser | null {
  const single = chat.participant ?? chat.attendee ?? chat.user;
  if (single) return single;
  const self = new Set(selfIds.filter(Boolean));
  const list = (chat.participants ?? chat.attendees ?? []).filter((u) => !self.has(u.id ?? "") && !self.has(u.provider_id ?? "") && !self.has(u.public_identifier ?? ""));
  return list.length === 1 ? list[0] : null;
}

export type MessageRow = { id: string; account_id: string; owner_id: number; chat_id: string; direction: "outbound"; sent_at: string };

/**
 * The row kept for a message, or null when it doesn't count: only messages
 * the rep sent (not received ones, nor LinkedIn's system events), with an id,
 * a chat and a time. The id makes a repeated webhook a no-op.
 */
export function sentMessageRow(m: UnipileMessage, accountId: string, ownerId: number, chatId?: string | null): MessageRow | null {
  if (!truthy(m.is_sender) || truthy(m.is_event)) return null;
  const chat = m.chat_id || chatId;
  const at = Date.parse(m.timestamp ?? "");
  if (!m.id || !chat || !Number.isFinite(at)) return null;
  return { id: String(m.id), account_id: accountId, owner_id: ownerId, chat_id: String(chat), direction: "outbound", sent_at: new Date(at).toISOString() };
}

// ---------- the GTM table ----------

export type LinkedinStats = { dms: number; people: number; connections: number };
export type LinkedinRow = LinkedinStats & { ownerId: number; name: string };
export type LinkedinTable = { rows: LinkedinRow[]; totals: LinkedinStats };

/**
 * One row per rep with a connected account (zeros when quiet), busiest first,
 * and the totals. Totals' people is everyone messaged once, however many reps
 * wrote to them, so it comes from the database, not a sum.
 */
export function linkedinTable(people: { ownerId: number; name: string }[], stats: Map<number, LinkedinStats>, totalPeople: number): LinkedinTable {
  const rows = people
    .map((p) => ({ ...p, ...(stats.get(p.ownerId) ?? { dms: 0, people: 0, connections: 0 }) }))
    .sort((a, b) => b.dms - a.dms || b.connections - a.connections || a.name.localeCompare(b.name));
  const totals = rows.reduce((t, r) => ({ dms: t.dms + r.dms, people: t.people, connections: t.connections + r.connections }), { dms: 0, people: totalPeople, connections: 0 });
  return { rows, totals };
}

// ---------- the backstop ----------

/** When a chat last had activity, by whichever field Unipile filled in. */
export function chatActivityAt(chat: UnipileChat): number {
  for (const t of [chat.timestamp, chat.last_message_at, chat.updated_at]) {
    const ms = Date.parse(t ?? "");
    if (Number.isFinite(ms)) return ms;
  }
  return NaN;
}

/**
 * The chats whose messages are worth reading this run: activity after both
 * the cursor and the newest message already saved for the chat (so a chat
 * the webhook covered isn't read again), newest first, at most `limit`.
 * Unipile allows 100 message reads a day per account, hence the cap.
 */
export function chatsToRead(chats: UnipileChat[], savedUpTo: Map<string, number>, since: Date, limit: number): { read: UnipileChat[]; left: number } {
  const due = chats
    .filter((c) => {
      const at = chatActivityAt(c);
      if (!Number.isFinite(at)) return true; // unknown: worth a look
      return at > since.getTime() && at > (savedUpTo.get(c.id) ?? 0) + 1_000;
    })
    .sort((a, b) => (chatActivityAt(b) || 0) - (chatActivityAt(a) || 0));
  return { read: due.slice(0, limit), left: Math.max(0, due.length - limit) };
}
