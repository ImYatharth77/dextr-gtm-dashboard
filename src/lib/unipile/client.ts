// A small Unipile V2 client for LinkedIn (https://developer.unipile.com/v2.0).
// Unipile limits each LinkedIn account to 10 requests a minute and 100 a day
// per endpoint, so requests are paced at one every 6.5 seconds and a 429 is
// never retried: the caller stops and the next run carries on.
//
// Only what the dashboard needs: accounts, chats, messages (no text is kept)
// and hosted-auth links. Response shapes are read loosely: fields Unipile
// doesn't send come back undefined, never as an error.

const INTERVAL_MS = 6_500;
const MAX_ATTEMPTS = 3;
const TIMEOUT_MS = 20_000;

export class UnipileError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "UnipileError";
  }
  /** Unipile's or LinkedIn's limit was hit: stop for this run. */
  get rateLimited() {
    return this.status === 429;
  }
}

/** A LinkedIn user as Unipile describes one (chat participant, new relation, message sender). */
export type UnipileUser = {
  id?: string;
  provider_id?: string;
  public_identifier?: string;
  display_name?: string;
  name?: string;
  first_name?: string;
  last_name?: string;
  profile_url?: string;
  public_profile_url?: string;
};

export type UnipileAccount = { id: string; provider?: string; name?: string; status?: string; user_id?: string; created_at?: string };

export type UnipileChat = {
  id: string;
  type?: string | number;
  timestamp?: string;
  updated_at?: string;
  last_message_at?: string;
  // The other person of a 1:1 chat, under whichever name Unipile uses for it.
  participant?: UnipileUser;
  attendee?: UnipileUser;
  user?: UnipileUser;
  participants?: UnipileUser[];
  attendees?: UnipileUser[];
};

export type UnipileMessage = {
  id: string;
  chat_id?: string;
  sender_id?: string;
  timestamp?: string;
  is_sender?: boolean | number;
  is_event?: boolean | number;
  is_deleted?: boolean | number;
};

type Page<T> = { data?: T[]; items?: T[]; has_more?: boolean; next_cursor?: string | null; cursor?: string | null };

type Deps = { fetch: typeof fetch; sleep: (ms: number) => Promise<void>; now: () => number; timeoutMs: number; attempts: number };

const defaultDeps: Deps = {
  fetch: (...args) => fetch(...args),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
  timeoutMs: TIMEOUT_MS,
  attempts: MAX_ATTEMPTS,
};

export class UnipileClient {
  private readonly deps: Deps;
  private nextAt = 0;
  requestCount = 0;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    deps: Partial<Deps> = {},
  ) {
    this.deps = { ...defaultDeps, ...deps };
  }

  private async pace() {
    const now = this.deps.now();
    const at = Math.max(now, this.nextAt);
    this.nextAt = at + INTERVAL_MS;
    if (at > now) await this.deps.sleep(at - now);
  }

  async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      await this.pace();
      this.requestCount++;
      let res: Response;
      try {
        res = await this.deps.fetch(`${this.baseUrl}${path}`, {
          method,
          headers: { "X-API-KEY": this.apiKey, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          cache: "no-store",
          signal: AbortSignal.timeout(this.deps.timeoutMs),
        });
      } catch (err) {
        if (attempt >= this.deps.attempts) throw new UnipileError(`Couldn't reach Unipile: ${(err as Error).message}`, 0);
        await this.deps.sleep(2_000 * attempt);
        continue;
      }
      if (res.ok) return (await res.json()) as T;
      const text = (await res.text()).slice(0, 300);
      // A 429 is a daily or per-minute cap: waiting inside this run won't help.
      if (res.status >= 500 && attempt < this.deps.attempts) {
        await this.deps.sleep(2_000 * attempt);
        continue;
      }
      throw new UnipileError(`Unipile ${method} ${path.split("?")[0]} answered ${res.status}: ${text}`, res.status);
    }
  }

  /** Connected LinkedIn accounts. */
  async linkedinAccounts(): Promise<UnipileAccount[]> {
    const out: UnipileAccount[] = [];
    for (let offset = 0; offset < 1_000; offset += 100) {
      const page = await this.request<Page<UnipileAccount>>("GET", `/accounts/?provider=linkedin&limit=100&offset=${offset}`);
      const rows = page.data ?? page.items ?? [];
      out.push(...rows.filter((a) => !a.provider || String(a.provider).toLowerCase() === "linkedin"));
      if (!page.has_more || !rows.length) break;
    }
    return out;
  }

  /** One page of an account's chats with activity after a time, newest first. */
  async chats(accountId: string, after: Date, offset = 0, limit = 50): Promise<{ chats: UnipileChat[]; more: boolean }> {
    const q = new URLSearchParams({ limit: String(limit), offset: String(offset), after: after.toISOString() });
    const page = await this.request<Page<UnipileChat>>("GET", `/${encodeURIComponent(accountId)}/chats?${q}`);
    const chats = page.data ?? page.items ?? [];
    return { chats, more: Boolean(page.has_more) && chats.length > 0 };
  }

  /** One chat, for its other participant. */
  async chat(accountId: string, chatId: string): Promise<UnipileChat> {
    return this.request<UnipileChat>("GET", `/${encodeURIComponent(accountId)}/chats/${encodeURIComponent(chatId)}`);
  }

  /** A chat's messages after a time (one page of up to 100). */
  async messages(accountId: string, chatId: string, after: Date, offset = 0): Promise<{ messages: UnipileMessage[]; more: boolean }> {
    const q = new URLSearchParams({ limit: "100", offset: String(offset), after: after.toISOString() });
    const page = await this.request<Page<UnipileMessage>>("GET", `/${encodeURIComponent(accountId)}/chats/${encodeURIComponent(chatId)}/messages?${q}`);
    const messages = page.data ?? page.items ?? [];
    return { messages, more: Boolean(page.has_more) && messages.length > 0 };
  }

  /** A hosted-auth link a rep opens to connect their LinkedIn. `state` comes back on the account.add webhook. */
  async createConnectLink(o: { expiresOn: Date; redirectUri: string; state: string }): Promise<string> {
    const res = await this.request<{ url?: string; link?: string; object?: string }>("POST", "/auth/link", {
      expires_on: o.expiresOn.toISOString(),
      redirect_uri: o.redirectUri,
      providers: ["linkedin"],
      state: o.state,
    });
    const url = res.url ?? res.link;
    if (!url) throw new UnipileError("Unipile made the link but didn't send its address back.", 0);
    return url;
  }
}
