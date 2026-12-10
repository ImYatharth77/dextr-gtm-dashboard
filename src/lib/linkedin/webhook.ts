// What a Unipile webhook call does, once its signature has been checked
// (app/api/webhooks/unipile/route.ts). Kept apart from the route so it's
// tested with an in-memory store. Unipile wants a 2xx within 5 seconds and
// retries after 2 and 12 seconds, so every call is quick and a repeat is a
// no-op (messages are keyed by their id).

import type { UnipileAccount, UnipileChat, UnipileMessage, UnipileUser } from "@/lib/unipile/client";
import { accountOwner, chatRecipient, LINKEDIN_ROLES, ownerFromState, personRow, sentMessageRow } from "./rules";
import type { LinkedinStore } from "./store";

/** Unipile's envelope around every event. */
export type UnipileEvent = {
  id?: string;
  type?: string;
  created_at?: string;
  account_id?: string;
  account_name?: string;
  state?: string;
  payload?: unknown;
};

export type EventResult = { status: "saved" | "ignored"; detail: string };

/** Looks up a chat for its recipient; may fail or be slow, which only delays "people messaged". */
export type ChatLookup = (accountId: string, chatId: string) => Promise<UnipileChat | null>;

export async function handleUnipileEvent(event: UnipileEvent, store: LinkedinStore, lookupChat: ChatLookup | null, now: Date = new Date()): Promise<EventResult> {
  const type = event.type ?? "";
  const accountId = event.account_id ?? (event.payload as { account_id?: string } | undefined)?.account_id;

  if (type === "account.add" || type === "account.reconnect") {
    const a = (event.payload ?? {}) as UnipileAccount & { state?: string; account?: UnipileAccount };
    const acc = a.account ?? a;
    const id = acc.id ?? accountId;
    if (!id) return { status: "ignored", detail: "No account id." };
    if (acc.provider && String(acc.provider).toLowerCase() !== "linkedin") return { status: "ignored", detail: "Not a LinkedIn account." };
    // A rep's own connect link names them in `state`; only a seller can be set that way.
    const rules = await store.ownerRules();
    const wanted = ownerFromState(event.state ?? a.state);
    const role = wanted !== null ? rules.roles.get(rules.merges.get(wanted) ?? wanted) : undefined;
    const owner = wanted !== null && role && LINKEDIN_ROLES.includes(role) ? wanted : undefined;
    await store.saveAccount({ account_id: id, name: acc.name ?? event.account_name ?? null, status: acc.status ?? "running", provider_user_id: acc.user_id ?? null, connected_at: acc.created_at ?? now.toISOString() }, owner);
    return { status: "saved", detail: owner ? `Account saved for owner ${owner}.` : "Account saved; map it to a rep in Settings → LinkedIn." };
  }

  if (type.startsWith("account.status.")) {
    if (!accountId) return { status: "ignored", detail: "No account id." };
    await store.saveAccount({ account_id: accountId, status: type.slice("account.status.".length) });
    return { status: "saved", detail: "Account status saved." };
  }

  if (type !== "message.new" && type !== "relation.new") return { status: "ignored", detail: `Event ${type || "(none)"} isn't used.` };
  if (!accountId) return { status: "ignored", detail: "No account id." };

  const rules = await store.ownerRules();
  const owner = accountOwner(accountId, rules);
  // Unmapped, excluded or non-seller accounts: nothing is stored at all.
  if (owner === null) return { status: "ignored", detail: "This account isn't tracked." };

  if (type === "relation.new") {
    const person = personRow(event.payload as UnipileUser);
    if (!person) return { status: "ignored", detail: "The new connection had no id." };
    await store.saveRelation(accountId, owner, person, event.created_at && Number.isFinite(Date.parse(event.created_at)) ? new Date(event.created_at).toISOString() : now.toISOString());
    return { status: "saved", detail: "Connection saved." };
  }

  const message = event.payload as UnipileMessage & { chat?: UnipileChat };
  const row = sentMessageRow(message ?? ({} as UnipileMessage), accountId, owner);
  if (!row) return { status: "ignored", detail: "Not a message the rep sent." };
  const added = await store.saveMessages([row]);

  // Who it went to, once per chat. A failed lookup is fine: the backstop fills it in.
  if (!(await store.hasChatPerson(accountId, row.chat_id))) {
    let chat: UnipileChat | null = message.chat ?? null;
    if (!chat && lookupChat) chat = await lookupChat(accountId, row.chat_id).catch(() => null);
    const person = chat ? personRow(chatRecipient(chat, [message.sender_id])) : null;
    if (person) await store.saveChatPerson(accountId, row.chat_id, person);
  }
  return { status: "saved", detail: added ? "Message saved." : "Message was already saved." };
}
