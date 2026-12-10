import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/logs", () => ({ logEvent: async () => {} }));

const { unipileWebhook } = await import("./webhook-route");
const { signBody } = await import("./rules");
const { NotSetUpError } = await import("./store");

const SECRET = "whsec_route";
const NOW = 1_765_400_000;
const config = { baseUrl: "https://api.unipile.com/v2", apiKey: "k", webhookSecret: SECRET };

function store(saved: string[] = [], fail?: Error) {
  return () => ({
    ownerRules: async () => {
      if (fail) throw fail;
      return { accounts: new Map([["acc_1", 7]]), merges: new Map(), excluded: new Set<number>(), roles: new Map([[7, "rep" as const]]) };
    },
    saveAccount: async () => {},
    saveMessages: async (rows: { id: string }[]) => {
      saved.push(...rows.map((r) => r.id));
      return rows.length;
    },
    hasChatPerson: async () => true,
    saveChatPerson: async () => {},
    saveRelation: async () => {},
  });
}

const body = JSON.stringify({ type: "message.new", account_id: "acc_1", payload: { id: "m1", chat_id: "c1", timestamp: "2026-12-10T17:00:00Z", is_sender: true } });
const post = (raw: string, signature: string | null) => new Request("https://x/api/webhooks/unipile", { method: "POST", body: raw, headers: signature ? { "unipile-signature": signature } : {} });

describe("POST /api/webhooks/unipile", () => {
  it("says LinkedIn isn't configured, without failing, when the env vars are unset", async () => {
    const res = await unipileWebhook({ config: null })(post(body, null));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: "not_configured" });
  });

  it("refuses unsigned, wrongly signed and stale calls", async () => {
    const hook = unipileWebhook({ config, store: store(), nowSec: () => NOW });
    expect((await hook(post(body, null))).status).toBe(401);
    expect((await hook(post(body, signBody(body, "wrong", NOW)))).status).toBe(401);
    expect((await hook(post(body, signBody(body, SECRET, NOW - 600)))).status).toBe(401);
  });

  it("saves a correctly signed event", async () => {
    const saved: string[] = [];
    const res = await unipileWebhook({ config, store: store(saved), nowSec: () => NOW, lookupChat: () => async () => null })(post(body, signBody(body, SECRET, NOW)));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "saved", detail: "Message saved." });
    expect(saved).toEqual(["m1"]);
  });

  it("rejects a signed body that isn't JSON", async () => {
    const raw = "not json";
    expect((await unipileWebhook({ config, store: store(), nowSec: () => NOW })(post(raw, signBody(raw, SECRET, NOW)))).status).toBe(400);
  });

  it("answers 503 when the LinkedIn tables haven't been created, and 500 (so Unipile retries) on other failures", async () => {
    const signed = () => post(body, signBody(body, SECRET, NOW));
    expect((await unipileWebhook({ config, store: store([], new NotSetUpError()), nowSec: () => NOW })(signed())).status).toBe(503);
    expect((await unipileWebhook({ config, store: store([], new Error("db down")), nowSec: () => NOW })(signed())).status).toBe(500);
  });
});
