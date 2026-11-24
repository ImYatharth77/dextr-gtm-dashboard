// A small HubSpot API client for the sync. Read-only, paced to stay under
// HubSpot's limits (100 requests per 10 seconds per app, and 5 per second
// for search), with retries when HubSpot says to slow down.
//
// API version 2026-09 (date-based paths). See
// https://developers.hubspot.com/docs/api-reference/latest/overview

export const HUBSPOT_API = "https://api.hubapi.com";
export const API_VERSION = "2026-09";

const GENERAL_INTERVAL_MS = 110; // about 9 requests a second
const SEARCH_INTERVAL_MS = 260; // about 4 a second
const MAX_ATTEMPTS = 6;
const SEARCH_PAGE_SIZE = 200;
// HubSpot refuses to page past 10,000 results for one search, so the search
// restarts from the last modified time it reached before hitting that.
const SEARCH_RESULT_CAP = 10_000;

export type HubSpotObject = {
  id: string;
  properties: Record<string, string | null | undefined>;
  propertiesWithHistory?: Record<string, HistoryEntry[]>;
  archived?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type HistoryEntry = {
  value: string;
  timestamp: string;
  sourceType?: string;
  sourceId?: string;
  updatedByUserId?: number;
};

export class HubSpotError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly path: string,
  ) {
    super(message);
    this.name = "HubSpotError";
  }
}

type Deps = {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
};

const defaultDeps: Deps = {
  fetch: (...args) => fetch(...args),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
};

export class HubSpotClient {
  private readonly deps: Deps;
  private nextGeneralAt = 0;
  private nextSearchAt = 0;
  requestCount = 0;

  constructor(
    private readonly token: string,
    deps: Partial<Deps> = {},
  ) {
    if (!token) throw new Error("Missing HUBSPOT_ACCESS_TOKEN.");
    this.deps = { ...defaultDeps, ...deps };
  }

  // Spaces requests out. Safe to call from parallel callers: each one books
  // the next free slot before waiting.
  private async pace(kind: "general" | "search") {
    const now = this.deps.now();
    if (kind === "search") {
      const at = Math.max(now, this.nextSearchAt, this.nextGeneralAt);
      this.nextSearchAt = at + SEARCH_INTERVAL_MS;
      this.nextGeneralAt = at + GENERAL_INTERVAL_MS;
      if (at > now) await this.deps.sleep(at - now);
    } else {
      const at = Math.max(now, this.nextGeneralAt);
      this.nextGeneralAt = at + GENERAL_INTERVAL_MS;
      if (at > now) await this.deps.sleep(at - now);
    }
  }

  /** Retries rate limits and HubSpot-side errors, unless retry is false (for creates, which mustn't run twice). */
  async request<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown, kind: "general" | "search" = "general", retry = true): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      await this.pace(kind);
      this.requestCount++;
      let res: Response;
      try {
        res = await this.deps.fetch(`${HUBSPOT_API}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${this.token}`,
            "Content-Type": "application/json",
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          cache: "no-store",
        });
      } catch (err) {
        if (!retry || attempt >= MAX_ATTEMPTS) throw new HubSpotError(`Couldn't reach HubSpot: ${(err as Error).message}`, 0, path);
        await this.deps.sleep(backoffMs(attempt));
        continue;
      }

      if (res.ok) return (await res.json()) as T;

      const text = await res.text();
      // Slow down and retry on rate limits and HubSpot-side errors.
      if (retry && (res.status === 429 || res.status >= 500) && attempt < MAX_ATTEMPTS) {
        const retryAfter = Number(res.headers.get("retry-after"));
        await this.deps.sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoffMs(attempt));
        continue;
      }
      throw new HubSpotError(describeError(res.status, text), res.status, path);
    }
  }

  /**
   * Every record of a type modified at or after `since`, oldest change first,
   * one page at a time. Restarts the search before the 10,000-result cap.
   */
  async *searchModifiedSince(
    objectType: string,
    modifiedProperty: string,
    since: Date | null,
    properties: string[],
  ): AsyncGenerator<HubSpotObject[]> {
    let sinceMs = since ? since.getTime() : 0;
    const seen = new Set<string>();
    for (;;) {
      let after: string | undefined;
      let fetchedThisQuery = 0;
      let lastModifiedMs = sinceMs;
      let restart = false;
      for (;;) {
        const page = await this.request<{
          results: HubSpotObject[];
          paging?: { next?: { after: string } };
        }>(
          "POST",
          `/crm/objects/${API_VERSION}/${objectType}/search`,
          {
            filterGroups: [{ filters: [{ propertyName: modifiedProperty, operator: "GTE", value: String(sinceMs) }] }],
            sorts: [{ propertyName: modifiedProperty, direction: "ASCENDING" }],
            properties: Array.from(new Set([...properties, modifiedProperty])),
            limit: SEARCH_PAGE_SIZE,
            ...(after ? { after } : {}),
          },
          "search",
        );
        fetchedThisQuery += page.results.length;
        // The restarted search repeats records modified at the restart time,
        // so drop any already returned.
        const fresh = page.results.filter((r) => !seen.has(r.id));
        for (const r of fresh) seen.add(r.id);
        for (const r of page.results) {
          const ms = Date.parse(r.properties[modifiedProperty] ?? "");
          if (Number.isFinite(ms) && ms > lastModifiedMs) lastModifiedMs = ms;
        }
        if (fresh.length) yield fresh;

        after = page.paging?.next?.after;
        if (!after) break;
        if (fetchedThisQuery + SEARCH_PAGE_SIZE > SEARCH_RESULT_CAP) {
          restart = true;
          break;
        }
      }
      if (!restart) return;
      if (lastModifiedMs <= sinceMs) {
        throw new HubSpotError(
          `More than ${SEARCH_RESULT_CAP} ${objectType} share one modified time, so the search can't move past them.`,
          0,
          objectType,
        );
      }
      sinceMs = lastModifiedMs;
    }
  }

  /** Tickets with exactly this subject created at or after `since`, newest first (at most 10). */
  async findTickets(subject: string, since: Date, properties: string[]): Promise<HubSpotObject[]> {
    const res = await this.request<{ results: HubSpotObject[] }>(
      "POST",
      `/crm/objects/${API_VERSION}/tickets/search`,
      {
        filterGroups: [
          {
            filters: [
              { propertyName: "subject", operator: "EQ", value: subject },
              { propertyName: "createdate", operator: "GTE", value: String(since.getTime()) },
            ],
          },
        ],
        sorts: [{ propertyName: "createdate", direction: "DESCENDING" }],
        properties,
        limit: 10,
      },
      "search",
    );
    return res.results;
  }

    /** Reads records by ID, 50 at a time, optionally with property history. */
  async batchRead(objectType: string, ids: string[], properties: string[], propertiesWithHistory: string[] = []) {
    const out: HubSpotObject[] = [];
    for (const chunk of chunks(ids, 50)) {
      const res = await this.request<{ results: HubSpotObject[] }>(
        "POST",
        `/crm/objects/${API_VERSION}/${objectType}/batch/read`,
        { inputs: chunk.map((id) => ({ id })), properties, propertiesWithHistory },
      );
      out.push(...res.results);
    }
    return out;
  }

  /**
   * IDs of records that were deleted (archived) in HubSpot, or null if
   * HubSpot can't list deleted records of this type (true for meetings).
   */
  async listArchivedIds(objectType: string): Promise<string[] | null> {
    const ids: string[] = [];
    let after: string | undefined;
    do {
      const qs = new URLSearchParams({ archived: "true", limit: "100", properties: "hs_object_id" });
      if (after) qs.set("after", after);
      let page: { results: HubSpotObject[]; paging?: { next?: { after: string } } };
      try {
        page = await this.request("GET", `/crm/objects/${API_VERSION}/${objectType}?${qs}`);
      } catch (err) {
        if (err instanceof HubSpotError && err.status === 400 && /deleted objects is not yet supported/i.test(err.message)) {
          return null;
        }
        throw err;
      }
      ids.push(...page.results.map((r) => r.id));
      after = page.paging?.next?.after;
    } while (after);
    return ids;
  }

  /** Every live (not deleted) record ID of a type. */
  async listAllIds(objectType: string, modifiedProperty: string): Promise<Set<string>> {
    const ids = new Set<string>();
    for await (const page of this.searchModifiedSince(objectType, modifiedProperty, null, [])) {
      for (const r of page) ids.add(r.id);
    }
    return ids;
  }

  /**
   * For each `from` record, the IDs of the `to` records it's linked to.
   * Follows paging for records with many links.
   */
  async associations(fromType: string, toType: string, fromIds: string[]): Promise<Map<string, string[]>> {
    const links = new Map<string, string[]>();
    for (const id of fromIds) links.set(id, []);
    let pending = fromIds.map((id) => ({ id, after: undefined as string | undefined }));
    while (pending.length) {
      const next: typeof pending = [];
      for (const chunk of chunks(pending, 100)) {
        const res = await this.request<{
          results: { from: { id: string }; to: { toObjectId: string | number }[]; paging?: { next?: { after: string } } }[];
        }>("POST", `/crm/associations/${API_VERSION}/${fromType}/${toType}/batch/read`, {
          inputs: chunk.map(({ id, after }) => (after ? { id, after } : { id })),
        });
        for (const r of res.results ?? []) {
          const list = links.get(r.from.id) ?? [];
          for (const t of r.to) {
            const toId = String(t.toObjectId);
            if (!list.includes(toId)) list.push(toId);
          }
          links.set(r.from.id, list);
          if (r.paging?.next?.after) next.push({ id: r.from.id, after: r.paging.next.after });
        }
      }
      pending = next;
    }
    return links;
  }

  /** Creates one record and returns it. Never retried: a retry after a lost reply would make a second one. */
  async create(objectType: string, properties: Record<string, string>): Promise<HubSpotObject> {
    return this.request<HubSpotObject>("POST", `/crm/objects/${API_VERSION}/${objectType}`, { properties }, "general", false);
  }

  /** Changes some of one record's properties and returns it. Never retried, like create. */
  async update(objectType: string, id: string, properties: Record<string, string>): Promise<HubSpotObject> {
    return this.request<HubSpotObject>("PATCH", `/crm/objects/${API_VERSION}/${objectType}/${id}`, { properties }, "general", false);
  }

  /** Links each pair with HubSpot's default (unlabelled) association. Safe to repeat. */
  async associate(fromType: string, toType: string, pairs: [string, string][]): Promise<void> {
    for (const chunk of chunks(pairs, 100)) {
      await this.request("POST", `/crm/associations/${API_VERSION}/${fromType}/${toType}/batch/associate/default`, {
        inputs: chunk.map(([from, to]) => ({ from: { id: from }, to: { id: to } })),
      });
    }
  }

  async owners() {
    const all: {
      id: string;
      email?: string;
      firstName?: string;
      lastName?: string;
      userId?: number;
      archived?: boolean;
    }[] = [];
    for (const archived of [false, true]) {
      let after: string | undefined;
      do {
        const qs = new URLSearchParams({ limit: "100", archived: String(archived) });
        if (after) qs.set("after", after);
        const page = await this.request<{ results: typeof all; paging?: { next?: { after: string } } }>(
          "GET",
          `/crm/owners/${API_VERSION}?${qs}`,
        );
        all.push(...page.results.map((o) => ({ ...o, archived })));
        after = page.paging?.next?.after;
      } while (after);
    }
    return all;
  }

  async dealPipelines() {
    return this.pipelines("deals");
  }

  /** Ticket pipelines and their statuses (New, Waiting on contact, Waiting on us, Closed). */
  async ticketPipelines() {
    return this.pipelines("tickets");
  }

  private async pipelines(objectType: "deals" | "tickets") {
    const res = await this.request<{
      results: {
        id: string;
        label: string;
        stages: { id: string; label: string; displayOrder: number; metadata?: Record<string, string> }[];
      }[];
    }>("GET", `/crm/pipelines/${API_VERSION}/${objectType}`);
    return res.results;
  }
}

export function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function backoffMs(attempt: number) {
  return Math.min(1000 * 2 ** (attempt - 1), 16_000);
}

// Turns HubSpot's error body into a message someone can act on.
export function describeError(status: number, body: string): string {
  let parsed: { message?: string; category?: string; errors?: { context?: { requiredGranularScopes?: string[] } }[]; context?: { requiredGranularScopes?: string[] } } = {};
  try {
    parsed = JSON.parse(body);
  } catch {
    // Not JSON; fall through to the raw text.
  }
  if (status === 401) {
    return "HubSpot rejected the access token. Check HUBSPOT_ACCESS_TOKEN, or create a new token for the private app.";
  }
  const scopes = new Set<string>([
    ...(parsed.context?.requiredGranularScopes ?? []),
    ...(parsed.errors ?? []).flatMap((e) => e.context?.requiredGranularScopes ?? []),
  ]);
  if (status === 403 && scopes.size) {
    return `The HubSpot private app is missing a permission. Add these scopes to it: ${[...scopes].join(", ")}.`;
  }
  return `HubSpot error ${status}: ${parsed.message ?? body.slice(0, 300)}`;
}
