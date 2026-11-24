import { describe, expect, it } from "vitest";
import { HubSpotClient, describeError, type HubSpotObject } from "./client";

type SearchBody = {
  filterGroups: { filters: { propertyName: string; operator: string; value: string }[] }[];
  sorts: { propertyName: string; direction: string }[];
  properties: string[];
  limit: number;
  after?: string;
  inputs: { id: string; after?: string }[];
};
type Call = { method: string; path: string; body: SearchBody };

// A fake HubSpot that answers from a handler and records each request.
function fakeHubSpot(handler: (call: Call, n: number) => { status?: number; body?: unknown; headers?: Record<string, string> }) {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  let clock = 0;
  const client = new HubSpotClient("pat-test", {
    fetch: (async (url: string, init: RequestInit) => {
      const call = { method: init.method ?? "GET", path: url.replace("https://api.hubapi.com", ""), body: init.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(call);
      const r = handler(call, calls.length);
      return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200, headers: r.headers });
    }) as unknown as typeof fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
  });
  return { client, calls, sleeps };
}

function records(from: number, count: number, modifiedMs: (i: number) => number): HubSpotObject[] {
  return Array.from({ length: count }, (_, k) => {
    const i = from + k;
    return { id: String(i), properties: { hs_lastmodifieddate: new Date(modifiedMs(i)).toISOString() } };
  });
}

describe("searchModifiedSince", () => {
  it("pages through results, oldest change first", async () => {
    const all = records(1, 450, (i) => 1_000_000 + i * 1000);
    const { client, calls } = fakeHubSpot((call) => {
      const start = call.body.after ? Number(call.body.after) : 0;
      const page = all.slice(start, start + call.body.limit);
      const next = start + call.body.limit < all.length ? { next: { after: String(start + call.body.limit) } } : undefined;
      return { body: { results: page, paging: next } };
    });

    const got: string[] = [];
    for await (const page of client.searchModifiedSince("deals", "hs_lastmodifieddate", null, ["dealname"])) {
      got.push(...page.map((r) => r.id));
    }
    expect(got).toHaveLength(450);
    expect(new Set(got).size).toBe(450);
    expect(calls).toHaveLength(3);
    expect(calls[0].path).toBe("/crm/objects/2026-09/deals/search");
    expect(calls[0].body.sorts).toEqual([{ propertyName: "hs_lastmodifieddate", direction: "ASCENDING" }]);
    expect(calls[0].body.filterGroups[0].filters[0]).toEqual({ propertyName: "hs_lastmodifieddate", operator: "GTE", value: "0" });
    expect(calls[0].body.properties).toContain("hs_lastmodifieddate");
  });

  it("restarts the search before HubSpot's 10,000-result cap, without duplicates or gaps", async () => {
    // 12,500 calls; every 10 share a modified time, like a bulk import.
    const all = records(1, 12_500, (i) => 5_000_000 + Math.floor(i / 10) * 1000);
    const { client, calls } = fakeHubSpot((call) => {
      const since = Number(call.body.filterGroups[0].filters[0].value);
      const matching = all.filter((r) => Date.parse(r.properties.hs_lastmodifieddate!) >= since);
      const start = call.body.after ? Number(call.body.after) : 0;
      if (start + call.body.limit > 10_000) return { status: 400, body: { message: "past 10k" } };
      const page = matching.slice(start, start + call.body.limit);
      const next = start + call.body.limit < matching.length ? { next: { after: String(start + call.body.limit) } } : undefined;
      return { body: { results: page, paging: next } };
    });

    const got: string[] = [];
    for await (const page of client.searchModifiedSince("calls", "hs_lastmodifieddate", null, [])) got.push(...page.map((r) => r.id));

    expect(got).toHaveLength(12_500);
    expect(new Set(got).size).toBe(12_500);
    const restarts = calls.filter((c) => !c.body.after).length;
    expect(restarts).toBe(2);
  });

  it("starts from the saved cursor", async () => {
    const { client, calls } = fakeHubSpot(() => ({ body: { results: [] } }));
    for await (const page of client.searchModifiedSince("emails", "hs_lastmodifieddate", new Date("2026-10-16T07:00:00Z"), [])) void page;
    expect(calls[0].body.filterGroups[0].filters[0].value).toBe(String(Date.parse("2026-10-16T07:00:00Z")));
  });
});

describe("retries and errors", () => {
  it("waits and retries when HubSpot says slow down, honoring Retry-After", async () => {
    const { client, calls, sleeps } = fakeHubSpot((_c, n) =>
      n === 1 ? { status: 429, headers: { "retry-after": "2" }, body: { message: "rate limit" } } : { body: { results: [] } },
    );
    await client.dealPipelines();
    expect(calls).toHaveLength(2);
    expect(sleeps).toContain(2000);
  });

  it("retries HubSpot server errors with growing waits, then gives up", async () => {
    const { client, calls } = fakeHubSpot(() => ({ status: 503, body: { message: "unavailable" } }));
    await expect(client.dealPipelines()).rejects.toThrow("HubSpot error 503");
    expect(calls).toHaveLength(6);
  });

  it("does not retry a bad token", async () => {
    const { client, calls } = fakeHubSpot(() => ({ status: 401, body: { message: "expired" } }));
    await expect(client.dealPipelines()).rejects.toThrow("rejected the access token");
    expect(calls).toHaveLength(1);
  });

  it("names the missing scopes", () => {
    const body = JSON.stringify({
      message: "This app hasn't been granted all required scopes to make this call.",
      errors: [{ context: { requiredGranularScopes: ["sales-email-read"] } }],
    });
    expect(describeError(403, body)).toBe("The HubSpot private app is missing a permission. Add these scopes to it: sales-email-read.");
  });

  it("spaces requests out to stay under the rate limit", async () => {
    const { client, sleeps } = fakeHubSpot(() => ({ body: { results: [] } }));
    for (let i = 0; i < 5; i++) await client.dealPipelines();
    // First request goes immediately; each later one waits 110 ms, which
    // keeps the sync at about 9 requests a second (HubSpot allows 10).
    expect(sleeps).toEqual([110, 110, 110, 110]);
  });
});

describe("associations", () => {
  it("follows paging for a record with many links and keeps unlinked records", async () => {
    const { client, calls } = fakeHubSpot((call) => {
      const input = call.body.inputs;
      if (!input[0].after) {
        return {
          body: {
            results: [
              { from: { id: "1" }, to: [{ toObjectId: 10 }, { toObjectId: 11 }], paging: { next: { after: "p2" } } },
              { from: { id: "2" }, to: [{ toObjectId: 20 }] },
            ],
          },
        };
      }
      return { body: { results: [{ from: { id: "1" }, to: [{ toObjectId: 12 }] }] } };
    });
    const links = await client.associations("calls", "contacts", ["1", "2", "3"]);
    expect(links.get("1")).toEqual(["10", "11", "12"]);
    expect(links.get("2")).toEqual(["20"]);
    expect(links.get("3")).toEqual([]);
    expect(calls[0].path).toBe("/crm/associations/2026-09/calls/contacts/batch/read");
    expect(calls[1].body.inputs).toEqual([{ id: "1", after: "p2" }]);
  });
});

describe("deleted records", () => {
  it("returns null when HubSpot can't list deleted records of a type (meetings)", async () => {
    const { client } = fakeHubSpot(() => ({
      status: 400,
      body: { message: "Paging through deleted objects is not yet supported for object type 0-47 (MEETING_EVENT)" },
    }));
    await expect(client.listArchivedIds("meetings")).resolves.toBeNull();
  });

  it("still fails loudly on other errors", async () => {
    const { client } = fakeHubSpot(() => ({ status: 400, body: { message: "bad request" } }));
    await expect(client.listArchivedIds("calls")).rejects.toThrow("HubSpot error 400");
  });

  it("lists deleted IDs across pages", async () => {
    const { client } = fakeHubSpot((call) =>
      call.path.includes("after=p2")
        ? { body: { results: [{ id: "3", properties: {} }] } }
        : { body: { results: [{ id: "1", properties: {} }, { id: "2", properties: {} }], paging: { next: { after: "p2" } } } },
    );
    await expect(client.listArchivedIds("calls")).resolves.toEqual(["1", "2", "3"]);
  });
});

describe("findTickets", () => {
  it("asks for tickets with exactly this name made since the attempt, newest first", async () => {
    const { client, calls } = fakeHubSpot(() => ({ body: { results: [{ id: "9", properties: { subject: "No-show charges fail" } }] } }));
    const since = new Date("2026-11-24T14:37:10Z");
    const found = await client.findTickets("No-show charges fail", since, ["subject", "createdate"]);
    expect(found.map((t) => t.id)).toEqual(["9"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].path).toMatch(/\/crm\/objects\/[^/]+\/tickets\/search$/);
    expect(calls[0].body.filterGroups[0].filters).toEqual([
      { propertyName: "subject", operator: "EQ", value: "No-show charges fail" },
      { propertyName: "createdate", operator: "GTE", value: String(since.getTime()) },
    ]);
    expect(calls[0].body.sorts).toEqual([{ propertyName: "createdate", direction: "DESCENDING" }]);
  });
});
