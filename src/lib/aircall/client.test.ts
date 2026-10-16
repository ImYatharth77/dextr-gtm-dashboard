import { describe, expect, it } from "vitest";
import { AircallClient, describeError, mapCall, type AircallCall } from "./client";

// A fake Aircall that answers from a handler and records each request path.
function fakeAircall(handler: (path: string, n: number) => { status?: number; body?: unknown; headers?: Record<string, string> }) {
  const paths: string[] = [];
  const sleeps: number[] = [];
  const auth: string[] = [];
  let clock = 1_800_000_000_000;
  const client = new AircallClient("api-id", "api-token", {
    fetch: (async (url: string, init: RequestInit) => {
      const path = url.replace("https://api.aircall.io", "");
      paths.push(path);
      auth.push(String((init.headers as Record<string, string>).Authorization));
      const r = handler(path, paths.length);
      return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200, headers: r.headers });
    }) as unknown as typeof fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
  });
  return { client, paths, sleeps, auth };
}

const call = (id: number, started: number): AircallCall => ({ id, started_at: started, direction: "outbound" });

describe("callsSince", () => {
  it("pages oldest first from the given time, 50 at a time, with Basic auth", async () => {
    const all = Array.from({ length: 120 }, (_, i) => call(i + 1, 1_760_000_000 + i));
    const { client, paths, auth } = fakeAircall((path) => {
      const q = new URLSearchParams(path.split("?")[1]);
      const page = Number(q.get("page"));
      const slice = all.slice((page - 1) * 50, page * 50);
      return { body: { calls: slice, meta: { next_page_link: page * 50 < all.length ? "next" : null } } };
    });
    const got: number[] = [];
    for await (const p of client.callsSince(1_760_000_000)) got.push(...p.map((c) => c.id));
    expect(got).toHaveLength(120);
    expect(paths[0]).toBe("/v1/calls?from=1760000000&order=asc&per_page=50&page=1");
    expect(auth[0]).toBe(`Basic ${Buffer.from("api-id:api-token").toString("base64")}`);
  });

  it("restarts before Aircall's 10,000-call cap, with no duplicates or gaps", async () => {
    // 12,345 calls, three per second.
    const all = Array.from({ length: 12_345 }, (_, i) => call(i + 1, 1_760_000_000 + Math.floor(i / 3)));
    const { client, paths } = fakeAircall((path) => {
      const q = new URLSearchParams(path.split("?")[1]);
      const from = Number(q.get("from"));
      const page = Number(q.get("page"));
      if (page * 50 > 10_000) return { status: 400, body: { message: "pagination limited to 10000" } };
      const matching = all.filter((c) => c.started_at! >= from);
      const slice = matching.slice((page - 1) * 50, page * 50);
      return { body: { calls: slice, meta: { next_page_link: page * 50 < matching.length ? "next" : null } } };
    });
    const got: number[] = [];
    for await (const p of client.callsSince(0)) got.push(...p.map((c) => c.id));
    expect(got).toHaveLength(12_345);
    expect(new Set(got).size).toBe(12_345);
    expect(paths.filter((p) => p.endsWith("page=1")).length).toBe(2);
  });
});

describe("rate limits and errors", () => {
  it("waits until Aircall's reset time after a 429", async () => {
    const { client, sleeps } = fakeAircall((_p, n) =>
      n === 1
        ? { status: 429, headers: { "x-aircallapi-reset": String(1_800_000_000 + 20) }, body: { error: "Too many requests" } }
        : { body: { users: [] } },
    );
    await client.users();
    expect(sleeps).toContain(20_500);
  });

  it("explains a rejected key without retrying", async () => {
    const { client, paths } = fakeAircall(() => ({ status: 401, body: { error: "Unauthorized" } }));
    await expect(client.users()).rejects.toThrow("Aircall rejected the API key");
    expect(paths).toHaveLength(1);
  });

  it("formats Aircall's error body", () => {
    expect(describeError(400, JSON.stringify({ error: "Bad request", troubleshoot: "Check from" }))).toBe(
      "Aircall error 400: Bad request: Check from",
    );
  });

  it("paces requests under 120 a minute", async () => {
    const { client, sleeps } = fakeAircall(() => ({ body: { users: [] } }));
    for (let i = 0; i < 3; i++) await client.users();
    expect(sleeps).toEqual([550, 550]);
  });
});

describe("users", () => {
  it("uses User V2", async () => {
    const { client, paths } = fakeAircall(() => ({ body: { users: [{ id: 1, email: "raghu@dextr.ai" }] } }));
    await expect(client.users()).resolves.toEqual([{ id: 1, email: "raghu@dextr.ai" }]);
    expect(paths[0]).toBe("/v2/users?per_page=50&page=1");
  });

  it("falls back to V1 if V2 isn't available", async () => {
    const { client, paths } = fakeAircall((path) =>
      path.startsWith("/v2") ? { status: 404, body: { error: "Not found" } } : { body: { users: [{ id: 2, email: "divya@dextr.ai" }] } },
    );
    await expect(client.users()).resolves.toEqual([{ id: 2, email: "divya@dextr.ai" }]);
    expect(paths[1]).toBe("/v1/users?per_page=50&page=1");
  });
});

describe("mapCall", () => {
  it("maps an answered outbound call, with talk time and tags", () => {
    const row = mapCall({
      id: 4048949957,
      direction: "outbound",
      status: "done",
      started_at: 1_760_810_000,
      answered_at: 1_760_810_020,
      ended_at: 1_760_810_392,
      duration: 392,
      raw_digits: "+1 843-555-0100",
      user: { id: 7, email: " Raghu@Dextr.ai ", name: "Raghu Ramdas" },
      number: { name: "US Sales" },
      tags: [{ id: 1, name: "Demo booked" }],
      comments: [{}, {}],
      recording: "https://example/rec.mp3",
    });
    expect(row).toMatchObject({
      id: 4048949957,
      direction: "outbound",
      started_at: new Date(1_760_810_000_000).toISOString(),
      duration_s: 392,
      talk_s: 372,
      user_email: "raghu@dextr.ai",
      line_name: "US Sales",
      has_recording: true,
      has_voicemail: false,
      tags: ["Demo booked"],
      comments_count: 2,
    });
  });

  it("leaves talk time empty for an unanswered call", () => {
    const row = mapCall({ id: 1, direction: "outbound", started_at: 1_760_810_000, ended_at: 1_760_810_030, answered_at: null });
    expect(row.answered_at).toBeNull();
    expect(row.talk_s).toBeNull();
  });
});
