import "server-only";
import { NextResponse } from "next/server";
import { logEvent } from "@/lib/logs";
import { createAdminClient } from "@/lib/supabase/admin";
import { unipileConfig, type UnipileConfig } from "@/lib/unipile/config";
import { UnipileClient } from "@/lib/unipile/client";
import { verifySignature } from "./rules";
import { DbLinkedinStore, NotSetUpError, type LinkedinStore } from "./store";
import { handleUnipileEvent, type ChatLookup, type UnipileEvent } from "./webhook";

// POST /api/webhooks/unipile. Unipile signs every call (unipile-signature,
// checked against UNIPILE_WEBHOOK_SECRET on the raw body) and wants a 2xx
// within 5 seconds. Without the env vars it answers 503 "not configured".

type Deps = { config: UnipileConfig | null; store: () => LinkedinStore; lookupChat: (c: UnipileConfig) => ChatLookup; nowSec: () => number };

const defaultDeps: Deps = {
  config: null,
  store: () => new DbLinkedinStore(createAdminClient()),
  // One quick request; anything slower is left to the backstop.
  lookupChat: (c) => {
    const client = new UnipileClient(c.baseUrl, c.apiKey, { timeoutMs: 2_500, attempts: 1 });
    return (accountId, chatId) => client.chat(accountId, chatId);
  },
  nowSec: () => Math.floor(Date.now() / 1000),
};

export function unipileWebhook(overrides: Partial<Deps> = {}) {
  return async function POST(request: Request): Promise<Response> {
    const deps = { ...defaultDeps, config: unipileConfig(), ...overrides };
    const cfg = deps.config;
    if (!cfg || !cfg.webhookSecret) {
      return NextResponse.json({ status: "not_configured", error: "Set UNIPILE_API_KEY and UNIPILE_WEBHOOK_SECRET to receive LinkedIn events." }, { status: 503 });
    }
    const raw = await request.text();
    const check = verifySignature(request.headers.get("unipile-signature"), raw, cfg.webhookSecret, deps.nowSec());
    if (!check.ok) return NextResponse.json({ error: check.reason }, { status: 401 });

    let event: UnipileEvent;
    try {
      event = JSON.parse(raw) as UnipileEvent;
    } catch {
      return NextResponse.json({ error: "Expected JSON." }, { status: 400 });
    }

    try {
      const result = await handleUnipileEvent(event, deps.store(), deps.lookupChat(cfg));
      return NextResponse.json(result);
    } catch (err) {
      if (err instanceof NotSetUpError) return NextResponse.json({ status: "not_set_up", error: err.message }, { status: 503 });
      await logEvent({ level: "error", source: "webhook:unipile", message: `Unipile webhook failed: ${(err as Error).message}`, path: "/api/webhooks/unipile", detail: { type: event.type } }).catch(() => {});
      // 500 makes Unipile retry (after 2 and 12 seconds); a repeat is harmless.
      return NextResponse.json({ error: "Couldn't save the event." }, { status: 500 });
    }
  };
}
