// Error messages fit for one line on the Logs page. When Supabase or another
// service is down, its gateway answers with a whole HTML error page, which
// would otherwise land in the logs as hundreds of lines of markup.

const MAX = 500;

/**
 * "Couldn't mark deleted contact records: Supabase returned 502: Bad gateway
 * (Cloudflare ray a4ce8196cccef031)" from a message ending in an HTML page;
 * other messages just have their whitespace collapsed and are cut to 500
 * characters.
 */
export function oneLineError(text: string | null | undefined): string {
  if (!text) return "";
  const htmlAt = text.search(/<!doctype html|<html[\s>]/i);
  if (htmlAt === -1) return cut(text.replace(/\s+/g, " ").trim());

  const before = text.slice(0, htmlAt).replace(/\s+/g, " ").trim();
  const page = text.slice(htmlAt);
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(page)?.[1]?.replace(/\s+/g, " ").trim();
  // Gateways title their pages "host | 502: Bad gateway"; name the service rather than the project's host.
  const [host, reason] = title?.includes("|") ? title.split("|").map((s) => s.trim()) : [null, title];
  const service = host ? (/supabase\.co$/i.test(host) ? "Supabase" : host) : "The server";
  const ray = /Ray ID:\s*(?:<[^>]+>)*\s*([0-9a-f]{8,})/i.exec(page)?.[1];
  const summary = `${service} returned ${reason || "an error page"}${ray ? ` (Cloudflare ray ${ray})` : ""}`;
  return cut(before ? `${before.replace(/:$/, "")}: ${summary}` : summary);
}

function cut(s: string): string {
  return s.length > MAX ? `${s.slice(0, MAX - 1)}…` : s;
}
