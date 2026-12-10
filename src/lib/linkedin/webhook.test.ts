import { describe, expect, it } from "vitest";
import type { MessageRow, OwnerRules, PersonRow } from "./rules";
import type { AccountInfo, LinkedinStore } from "./store";
import { handleUnipileEvent, type UnipileEvent } from "./webhook";

const RAGHU = 167992833;
const SAJID = 166889552;
const FDE = 170000001;

class MemoryStore implements LinkedinStore {
  accounts = new Map<string, AccountInfo & { owner_id: number | null }>([
    ["acc_raghu", { account_id: "acc_raghu", owner_id: RAGHU }],
    ["acc_sajid", { account_id: "acc_sajid", owner_id: SAJID }],
    ["acc_new", { account_id: "acc_new", owner_id: null }],
  ]);
  messages = new Map<string, MessageRow>();
  chats = new Map<string, PersonRow>();
  relations: { accountId: string; ownerId: number; person: PersonRow; at: string }[] = [];

  async ownerRules(): Promise<OwnerRules> {
    return {
      accounts: new Map([...this.accounts.values()].map((a) => [a.account_id, a.owner_id])),
      merges: new Map(),
      excluded: new Set([SAJID]),
      roles: new Map([
        [RAGHU, "rep"],
        [SAJID, "leadership"],
        [FDE, "onboarding"],
      ]),
    };
  }
  async saveAccount(a: AccountInfo, ownerId?: number | null) {
    const prev = this.accounts.get(a.account_id);
    this.accounts.set(a.account_id, { ...prev, ...a, owner_id: ownerId === undefined ? (prev?.owner_id ?? null) : ownerId });
  }
  async saveMessages(rows: MessageRow[]) {
    let added = 0;
    for (const r of rows) {
      if (this.messages.has(r.id)) continue;
      this.messages.set(r.id, r);
      added++;
    }
    return added;
  }
  async hasChatPerson(accountId: string, chatId: string) {
    return this.chats.has(`${accountId}|${chatId}`);
  }
  async saveChatPerson(accountId: string, chatId: string, person: PersonRow) {
    this.chats.set(`${accountId}|${chatId}`, person);
  }
  async saveRelation(accountId: string, ownerId: number, person: PersonRow, at: string) {
    this.relations.push({ accountId, ownerId, person, at });
  }
}

const sent = (o: Partial<UnipileEvent> = {}, payload: Record<string, unknown> = {}): UnipileEvent => ({
  type: "message.new",
  account_id: "acc_raghu",
  created_at: "2026-12-10T17:00:01Z",
  payload: { id: "msg_1", chat_id: "chat_1", sender_id: "me", timestamp: "2026-12-10T17:00:00Z", is_sender: true, text: "Hello Jane, quick question", ...payload },
  ...o,
});

const lookup = async () => ({ id: "chat_1", attendees: [{ id: "me" }, { id: "ACo1", public_identifier: "jane-doe", display_name: "Jane Doe" }] });

describe("handleUnipileEvent: messages", () => {
  it("saves a message the rep sent, with who it went to, and never its text", async () => {
    const store = new MemoryStore();
    expect(await handleUnipileEvent(sent(), store, lookup)).toEqual({ status: "saved", detail: "Message saved." });
    expect(store.messages.get("msg_1")).toEqual({ id: "msg_1", account_id: "acc_raghu", owner_id: RAGHU, chat_id: "chat_1", direction: "outbound", sent_at: "2026-12-10T17:00:00.000Z" });
    expect(JSON.stringify([...store.messages.values()])).not.toContain("Hello Jane");
    expect(store.chats.get("acc_raghu|chat_1")).toEqual({ person_id: "jane-doe", person_name: "Jane Doe", person_url: "https://www.linkedin.com/in/jane-doe" });
  });

  it("counts a repeated webhook once and doesn't look the chat up again", async () => {
    const store = new MemoryStore();
    let lookups = 0;
    const counting = async () => {
      lookups++;
      return lookup();
    };
    await handleUnipileEvent(sent(), store, counting);
    expect(await handleUnipileEvent(sent(), store, counting)).toEqual({ status: "saved", detail: "Message was already saved." });
    expect(store.messages.size).toBe(1);
    expect(lookups).toBe(1);
  });

  it("ignores received messages and LinkedIn's system events", async () => {
    const store = new MemoryStore();
    expect((await handleUnipileEvent(sent({}, { is_sender: false }), store, lookup)).status).toBe("ignored");
    expect((await handleUnipileEvent(sent({}, { is_event: true }), store, lookup)).status).toBe("ignored");
    expect(store.messages.size).toBe(0);
  });

  it("stores nothing for an excluded owner, an unmapped account or an unknown one", async () => {
    const store = new MemoryStore();
    for (const account_id of ["acc_sajid", "acc_new", "acc_nobody"]) {
      expect(await handleUnipileEvent(sent({ account_id }), store, lookup)).toEqual({ status: "ignored", detail: "This account isn't tracked." });
    }
    expect(store.messages.size + store.chats.size).toBe(0);
  });

  it("still saves the message when the chat lookup fails", async () => {
    const store = new MemoryStore();
    const failing = async () => {
      throw new Error("429");
    };
    expect((await handleUnipileEvent(sent(), store, failing)).status).toBe("saved");
    expect(store.messages.size).toBe(1);
    expect(store.chats.size).toBe(0);
  });
});

describe("handleUnipileEvent: connections and accounts", () => {
  it("saves a new connection for a tracked account, dated by the event", async () => {
    const store = new MemoryStore();
    const r = await handleUnipileEvent({ type: "relation.new", account_id: "acc_raghu", created_at: "2026-12-10T09:00:00Z", payload: { provider_id: "ACo9", display_name: "Sam Lee" } }, store, null);
    expect(r.status).toBe("saved");
    expect(store.relations).toEqual([{ accountId: "acc_raghu", ownerId: RAGHU, person: { person_id: "ACo9", person_name: "Sam Lee", person_url: null }, at: "2026-12-10T09:00:00.000Z" }]);
  });

  it("files a newly connected account under the rep named in the connect link, but only a seller", async () => {
    const store = new MemoryStore();
    await handleUnipileEvent({ type: "account.add", account_id: "acc_x", state: `owner:${RAGHU}`, payload: { id: "acc_x", provider: "LINKEDIN", name: "Raghu R", status: "running" } }, store, null);
    expect(store.accounts.get("acc_x")?.owner_id).toBe(RAGHU);
    await handleUnipileEvent({ type: "account.add", account_id: "acc_y", payload: { id: "acc_y", provider: "LINKEDIN", state: `owner:${FDE}` } }, store, null);
    expect(store.accounts.get("acc_y")?.owner_id).toBeNull();
  });

  it("keeps an account's existing owner when it reconnects or changes status", async () => {
    const store = new MemoryStore();
    await handleUnipileEvent({ type: "account.reconnect", account_id: "acc_raghu", payload: { id: "acc_raghu", provider: "LINKEDIN" } }, store, null);
    await handleUnipileEvent({ type: "account.status.disconnected", account_id: "acc_raghu" }, store, null);
    expect(store.accounts.get("acc_raghu")).toMatchObject({ owner_id: RAGHU, status: "disconnected" });
  });

  it("ignores events it doesn't use", async () => {
    expect(await handleUnipileEvent({ type: "message.update", account_id: "acc_raghu" }, new MemoryStore(), null)).toEqual({ status: "ignored", detail: "Event message.update isn't used." });
  });
});
