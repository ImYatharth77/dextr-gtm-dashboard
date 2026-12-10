import { describe, expect, it } from "vitest";
import { linkedinDue, linkedinFinishedCursor, linkedinStart } from "@/lib/sync/cursor";
import { unipileBaseUrl, unipileConfig } from "@/lib/unipile/config";
import { accountOwner, chatRecipient, linkedinTable, ownerFromState, personRow, sentMessageRow, signBody, stateFor, verifySignature, type OwnerRules } from "./rules";

const SECRET = "whsec_test";
const NOW = 1_765_000_000;

describe("verifySignature", () => {
  const body = '{"type":"message.new","payload":{"id":"m1"}}';

  it("accepts Unipile's signature on the raw body", () => {
    expect(verifySignature(signBody(body, SECRET, NOW), body, SECRET, NOW)).toEqual({ ok: true });
    expect(verifySignature(signBody(body, SECRET, NOW - 299), body, SECRET, NOW)).toEqual({ ok: true });
  });

  it("refuses a missing, malformed, wrong, tampered or stale signature", () => {
    expect(verifySignature(null, body, SECRET, NOW)).toMatchObject({ ok: false, reason: "No unipile-signature header." });
    expect(verifySignature("v0=abc", body, SECRET, NOW)).toMatchObject({ ok: false, reason: "Malformed signature header." });
    expect(verifySignature(signBody(body, "other", NOW), body, SECRET, NOW)).toMatchObject({ ok: false, reason: "Signature doesn't match." });
    expect(verifySignature(signBody(body, SECRET, NOW), body.replace("m1", "m2"), SECRET, NOW)).toMatchObject({ ok: false });
    expect(verifySignature(signBody(body, SECRET, NOW - 301), body, SECRET, NOW)).toMatchObject({ ok: false, reason: "Signature is too old." });
  });
});

describe("accountOwner", () => {
  const rules: OwnerRules = {
    accounts: new Map<string, number | null>([
      ["acc_raghu", 167992833],
      ["acc_alex_old", 168318346],
      ["acc_sajid", 166889552],
      ["acc_fde", 170000001],
      ["acc_new", null],
    ]),
    merges: new Map([[168318346, 104692773]]),
    excluded: new Set([166889552]),
    roles: new Map([
      [167992833, "rep"],
      [104692773, "enterprise"],
      [166889552, "leadership"],
      [170000001, "onboarding"],
    ]),
  };

  it("files a seller's account under them, following owner merges", () => {
    expect(accountOwner("acc_raghu", rules)).toBe(167992833);
    expect(accountOwner("acc_alex_old", rules)).toBe(104692773);
  });

  it("keeps nothing for an excluded owner, a non-seller, or an unmapped or unknown account", () => {
    expect(accountOwner("acc_sajid", rules)).toBeNull();
    expect(accountOwner("acc_fde", rules)).toBeNull();
    expect(accountOwner("acc_new", rules)).toBeNull();
    expect(accountOwner("acc_unknown", rules)).toBeNull();
  });

  it("also blocks an excluded old owner whose records were merged into someone", () => {
    expect(accountOwner("acc_alex_old", { ...rules, excluded: new Set([168318346]) })).toBeNull();
  });
});

describe("connect-link state", () => {
  it("round-trips an owner id and rejects anything else", () => {
    expect(ownerFromState(stateFor(167992833))).toBe(167992833);
    expect(ownerFromState("owner:abc")).toBeNull();
    expect(ownerFromState(undefined)).toBeNull();
    expect(ownerFromState("167992833")).toBeNull();
  });
});

describe("sentMessageRow", () => {
  const m = { id: "msg_1", chat_id: "chat_1", timestamp: "2026-12-08T17:00:00.000Z", is_sender: true };

  it("keeps a message the rep sent, without its text", () => {
    expect(sentMessageRow({ ...m, text: "Hi there" } as never, "acc_1", 7)).toEqual({ id: "msg_1", account_id: "acc_1", owner_id: 7, chat_id: "chat_1", direction: "outbound", sent_at: "2026-12-08T17:00:00.000Z" });
    expect(sentMessageRow({ ...m, is_sender: 1, chat_id: undefined }, "acc_1", 7, "chat_9")).toMatchObject({ chat_id: "chat_9" });
  });

  it("skips received messages, system events and incomplete ones", () => {
    expect(sentMessageRow({ ...m, is_sender: false }, "acc_1", 7)).toBeNull();
    expect(sentMessageRow({ ...m, is_event: true }, "acc_1", 7)).toBeNull();
    expect(sentMessageRow({ ...m, timestamp: "soon" }, "acc_1", 7)).toBeNull();
    expect(sentMessageRow({ ...m, chat_id: undefined }, "acc_1", 7)).toBeNull();
  });
});

describe("chatRecipient and personRow", () => {
  it("finds the other person of a 1:1 chat under any of Unipile's names", () => {
    expect(chatRecipient({ id: "c", participant: { public_identifier: "jane" } })?.public_identifier).toBe("jane");
    expect(chatRecipient({ id: "c", attendees: [{ id: "me" }, { id: "them" }] }, ["me"])?.id).toBe("them");
  });

  it("gives no single recipient for a group chat", () => {
    expect(chatRecipient({ id: "c", attendees: [{ id: "a" }, { id: "b" }] })).toBeNull();
    expect(chatRecipient({ id: "c" })).toBeNull();
  });

  it("keeps a person's id, name and profile link", () => {
    expect(personRow({ id: "ACo1", public_identifier: "jane-doe", first_name: "Jane", last_name: "Doe" })).toEqual({
      person_id: "jane-doe",
      person_name: "Jane Doe",
      person_url: "https://www.linkedin.com/in/jane-doe",
    });
    expect(personRow({ provider_id: "ACo2", display_name: " Sam ", profile_url: "https://x" })).toEqual({ person_id: "ACo2", person_name: "Sam", person_url: "https://x" });
    expect(personRow({ display_name: "No id" })).toBeNull();
  });
});

describe("linkedinTable", () => {
  it("lists every connected rep, busiest first, with totals; people in the totals come from the database", () => {
    const t = linkedinTable(
      [
        { ownerId: 1, name: "Bill" },
        { ownerId: 2, name: "Raghu" },
        { ownerId: 3, name: "Alex" },
      ],
      new Map([
        [1, { dms: 4, people: 3, connections: 1 }],
        [2, { dms: 10, people: 8, connections: 0 }],
      ]),
      10,
    );
    expect(t.rows.map((r) => [r.name, r.dms])).toEqual([
      ["Raghu", 10],
      ["Bill", 4],
      ["Alex", 0],
    ]);
    expect(t.totals).toEqual({ dms: 14, people: 10, connections: 1 });
  });
});

describe("unipileConfig", () => {
  it("is null without an API key, so LinkedIn shows as not configured", () => {
    expect(unipileConfig({})).toBeNull();
    expect(unipileConfig({ UNIPILE_API_KEY: "  " })).toBeNull();
  });

  it("uses Unipile's V2 address unless UNIPILE_DSN says otherwise", () => {
    expect(unipileConfig({ UNIPILE_API_KEY: "k" })).toEqual({ baseUrl: "https://api.unipile.com/v2", apiKey: "k", webhookSecret: null });
    expect(unipileBaseUrl("api8.unipile.com:13851")).toBe("https://api8.unipile.com:13851/v2");
    expect(unipileBaseUrl("https://api.unipile.com/v2/")).toBe("https://api.unipile.com/v2");
    expect(unipileBaseUrl("https://api4.unipile.com:13444/api/v1")).toBe("https://api4.unipile.com:13444/v2");
  });
});

describe("LinkedIn cursor", () => {
  const run = Date.parse("2026-12-10T18:00:00Z");

  it("starts 30 days back the first time, then from the cursor", () => {
    expect(linkedinStart(null, run).toISOString()).toBe("2026-11-10T18:00:00.000Z");
    expect(linkedinStart(new Date("2026-12-10T16:00:00Z"), run).toISOString()).toBe("2026-12-10T16:00:00.000Z");
    expect(linkedinFinishedCursor(run).toISOString()).toBe("2026-12-10T17:00:00.000Z");
  });

  it("reads an account at most about once an hour, to stay inside Unipile's daily allowance", () => {
    expect(linkedinDue(null, run)).toBe(true);
    expect(linkedinDue(new Date(run - 30 * 60_000), run)).toBe(false);
    expect(linkedinDue(new Date(run - 56 * 60_000), run)).toBe(true);
  });
});

describe("chatsToRead", () => {
  const since = new Date("2026-12-10T16:00:00Z");
  const chat = (id: string, at?: string) => ({ id, timestamp: at });

  it("reads only chats with activity after the cursor and after what's saved, newest first, up to the cap", async () => {
    const { chatsToRead } = await import("./rules");
    const chats = [chat("old", "2026-12-10T15:00:00Z"), chat("covered", "2026-12-10T17:00:00Z"), chat("a", "2026-12-10T17:30:00Z"), chat("b", "2026-12-10T18:00:00Z"), chat("c", "2026-12-10T16:30:00Z"), chat("unknown")];
    const saved = new Map([["covered", Date.parse("2026-12-10T17:00:00Z")]]);
    const r = chatsToRead(chats, saved, since, 3);
    expect(r.read.map((c) => c.id)).toEqual(["b", "a", "c"]);
    expect(r.left).toBe(1);
  });
});
