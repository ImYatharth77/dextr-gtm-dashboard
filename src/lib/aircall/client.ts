// A small read-only Aircall API client for the sync. Paced under Aircall's
// limit of 120 requests a minute per company, with retries when Aircall says
// to slow down. See https://developers.aircall.io/api-references

export const AIRCALL_API = "https://api.aircall.io";

const INTERVAL_MS = 550; // about 109 requests a minute
const MAX_ATTEMPTS = 6;
const PAGE_SIZE = 50; // Aircall's maximum
// Aircall stops paging at 10,000 calls per query, so the list restarts from
// the last start time reached before hitting that.
const RESULT_CAP = 10_000;

export type AircallUser = { id: number; email?: string | null; name?: string | null; available?: boolean | null };

export type AircallCall = {
  id: number;
  direction?: string | null;
  status?: string | null;
  started_at?: number | null;
  answered_at?: number | null;
  ended_at?: number | null;
  duration?: number | null;
  raw_digits?: string | null;
  missed_call_reason?: string | null;
  voicemail?: string | null;
  recording?: string | null;
  user?: AircallUser | null;
  number?: { name?: string | null; digits?: string | null } | null;
  tags?: { id?: number; name?: string }[] | null;
  comments?: unknown[] | null;
};

export class AircallError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AircallError";
  }
}

type Deps = { fetch: typeof fetch; sleep: (ms: number) => Promise<void>; now: () => number };

const defaultDeps: Deps = {
  fetch: (...args) => fetch(...args),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
};

export class AircallClient {
  private readonly deps: Deps;
  private readonly auth: string;
  private nextAt = 0;
  requestCount = 0;

  constructor(apiId: string, apiToken: string, deps: Partial<Deps> = {}) {
    if (!apiId || !apiToken) throw new Error("Missing AIRCALL_API_ID or AIRCALL_API_TOKEN.");
    this.auth = `Basic ${Buffer.from(`${apiId}:${apiToken}`).toString("base64")}`;
    this.deps = { ...defaultDeps, ...deps };
  }

  private async pace() {
    const now = this.deps.now();
    const at = Math.max(now, this.nextAt);
    this.nextAt = at + INTERVAL_MS;
    if (at > now) await this.deps.sleep(at - now);
  }

  async get<T>(path: string): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      await this.pace();
      this.requestCount++;
      let res: Response;
      try {
        res = await this.deps.fetch(`${AIRCALL_API}${path}`, { headers: { Authorization: this.auth }, cache: "no-store" });
      } catch (err) {
        if (attempt >= MAX_ATTEMPTS) throw new AircallError(`Couldn't reach Aircall: ${(err as Error).message}`, 0);
        await this.deps.sleep(backoffMs(attempt));
        continue;
      }
      if (res.ok) return (await res.json()) as T;

      const body = await res.text();
      if ((res.status === 429 || res.status >= 500) && attempt < MAX_ATTEMPTS) {
        // X-AircallApi-Reset is the UNIX time (seconds) the limit resets.
        const reset = Number(res.headers.get("x-aircallapi-reset"));
        const wait = Number.isFinite(reset) && reset > 0 ? reset * 1000 - this.deps.now() + 500 : NaN;
        await this.deps.sleep(Number.isFinite(wait) && wait > 0 && wait < 70_000 ? wait : backoffMs(attempt));
        continue;
      }
      throw new AircallError(describeError(res.status, body), res.status);
    }
  }

  /**
   * Calls that started at or after `since` (UNIX seconds), oldest first, one
   * page at a time. Restarts the list before Aircall's 10,000-call cap.
   */
  async *callsSince(sinceSec: number): AsyncGenerator<AircallCall[]> {
    let from = Math.max(0, Math.floor(sinceSec));
    const seen = new Set<number>();
    for (;;) {
      let fetched = 0;
      let lastStarted = from;
      let restart = false;
      for (let page = 1; ; page++) {
        const qs = new URLSearchParams({ from: String(from), order: "asc", per_page: String(PAGE_SIZE), page: String(page) });
        const res = await this.get<{ calls: AircallCall[]; meta?: { next_page_link?: string | null } }>(`/v1/calls?${qs}`);
        const calls = res.calls ?? [];
        fetched += calls.length;
        for (const c of calls) if (c.started_at && c.started_at > lastStarted) lastStarted = c.started_at;
        const fresh = calls.filter((c) => !seen.has(c.id));
        for (const c of fresh) seen.add(c.id);
        if (fresh.length) yield fresh;
        if (!res.meta?.next_page_link || calls.length < PAGE_SIZE) break;
        if (fetched + PAGE_SIZE > RESULT_CAP) {
          restart = true;
          break;
        }
      }
      if (!restart) return;
      if (lastStarted <= from) throw new AircallError(`More than ${RESULT_CAP} calls share one start time.`, 0);
      from = lastStarted;
    }
  }

  /** Everyone with an Aircall login. Uses User V2, falling back to V1. */
  async users(): Promise<AircallUser[]> {
    const out: AircallUser[] = [];
    try {
      for (let page = 1; ; page++) {
        const res = await this.get<{ users?: AircallUser[]; meta?: { next_page_link?: string | null } }>(
          `/v2/users?per_page=${PAGE_SIZE}&page=${page}`,
        );
        out.push(...(res.users ?? []));
        if (!res.meta?.next_page_link || (res.users ?? []).length < PAGE_SIZE) return out;
      }
    } catch (err) {
      if (!(err instanceof AircallError) || (err.status !== 404 && err.status !== 400)) throw err;
    }
    out.length = 0;
    for (let page = 1; ; page++) {
      const res = await this.get<{ users?: AircallUser[]; meta?: { next_page_link?: string | null } }>(
        `/v1/users?per_page=${PAGE_SIZE}&page=${page}`,
      );
      out.push(...(res.users ?? []));
      if (!res.meta?.next_page_link || (res.users ?? []).length < PAGE_SIZE) return out;
    }
  }
}

function backoffMs(attempt: number) {
  return Math.min(1000 * 2 ** (attempt - 1), 30_000);
}

export function describeError(status: number, body: string): string {
  if (status === 401 || status === 403) {
    return "Aircall rejected the API key. Check AIRCALL_API_ID and AIRCALL_API_TOKEN, or create a new key in Aircall (Company settings > API Keys).";
  }
  let message = body.slice(0, 300);
  try {
    const parsed = JSON.parse(body) as { message?: string; error?: string; troubleshoot?: string };
    message = [parsed.error, parsed.message, parsed.troubleshoot].filter(Boolean).join(": ") || message;
  } catch {
    // Not JSON.
  }
  return `Aircall error ${status}: ${message}`;
}

/** A call as a row for the aircall_calls table. */
export function mapCall(c: AircallCall) {
  const iso = (sec?: number | null) => (sec ? new Date(sec * 1000).toISOString() : null);
  const talk = c.answered_at && c.ended_at && c.ended_at >= c.answered_at ? c.ended_at - c.answered_at : null;
  return {
    id: c.id,
    direction: c.direction ?? null,
    status: c.status ?? null,
    started_at: iso(c.started_at),
    answered_at: iso(c.answered_at),
    ended_at: iso(c.ended_at),
    duration_s: c.duration ?? null,
    talk_s: talk,
    user_id: c.user?.id ?? null,
    user_email: c.user?.email?.trim().toLowerCase() || null,
    user_name: c.user?.name?.trim() || null,
    raw_digits: c.raw_digits ?? null,
    line_name: c.number?.name ?? null,
    missed_call_reason: c.missed_call_reason ?? null,
    has_voicemail: Boolean(c.voicemail),
    has_recording: Boolean(c.recording),
    tags: (c.tags ?? []).map((t) => t.name).filter(Boolean),
    comments_count: (c.comments ?? []).length,
  };
}
