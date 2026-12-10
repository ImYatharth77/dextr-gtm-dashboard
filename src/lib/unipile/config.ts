// Unipile (LinkedIn) settings from the environment. Everything LinkedIn does
// checks unipileConfig() first: unset means "not configured", shown as such,
// never an error.
//   UNIPILE_DSN            optional; the API address. V2 has one address,
//                          https://api.unipile.com, which is used when unset.
//   UNIPILE_API_KEY        the access token from Unipile's dashboard.
//   UNIPILE_WEBHOOK_SECRET the secret Unipile gives the webhook endpoint.

export const UNIPILE_DEFAULT_BASE = "https://api.unipile.com/v2";

export type UnipileConfig = { baseUrl: string; apiKey: string; webhookSecret: string | null };

/** The API's V2 base URL from UNIPILE_DSN: a host, host:port or URL, with /v2 added when missing. */
export function unipileBaseUrl(dsn: string | undefined): string {
  const raw = dsn?.trim();
  if (!raw) return UNIPILE_DEFAULT_BASE;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  const url = withScheme.replace(/\/+$/, "").replace(/\/api\/v1$/i, "");
  return /\/v2$/i.test(url) ? url : `${url}/v2`;
}

/** The settings, or null when the API key isn't set. */
export function unipileConfig(env: Record<string, string | undefined> = process.env): UnipileConfig | null {
  const apiKey = env.UNIPILE_API_KEY?.trim();
  if (!apiKey) return null;
  return { baseUrl: unipileBaseUrl(env.UNIPILE_DSN), apiKey, webhookSecret: env.UNIPILE_WEBHOOK_SECRET?.trim() || null };
}
