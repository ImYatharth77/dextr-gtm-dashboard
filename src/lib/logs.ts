import "server-only";
import { oneLineError } from "@/lib/error-text";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Debug logs for the Logs page. Writing a log never throws and never slows a
// request down much: if the log can't be saved, it goes to the console only.

/**
 * Whether the logged-in person can open the Logs page. The list lives in one
 * place, the database's can_view_logs(), which also guards the log tables.
 * Asked once per request.
 */
export const canViewLogs = cache(async (): Promise<boolean> => {
  const db = await createClient();
  const { data, error } = await db.rpc("can_view_logs");
  return !error && data === true;
});

export type LogEntry = {
  level: "error" | "warn" | "info";
  source: string; // server, browser, sync:hubspot, sync:aircall
  message: string;
  path?: string | null;
  digest?: string | null;
  userEmail?: string | null;
  detail?: Record<string, unknown>;
};

// Keys whose values are never stored, wherever they appear in the detail.
const SECRET_KEY = /authorization|cookie|token|secret|password|apikey|api_key/i;

export function scrub(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[cut]";
  if (typeof value === "string") return value.length > 4000 ? `${value.slice(0, 4000)}…` : value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => scrub(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) ? "[hidden]" : scrub(v, depth + 1)]));
  }
  return value;
}

/** The parts of an error worth keeping: message, name, stack, digest and cause. */
export function describeError(err: unknown): { message: string; detail: Record<string, unknown>; digest: string | null } {
  if (err instanceof Error) {
    const digest = "digest" in err && err.digest ? String(err.digest) : null;
    return {
      message: err.message || err.name,
      digest,
      detail: { name: err.name, stack: err.stack, cause: err.cause instanceof Error ? err.cause.message : err.cause },
    };
  }
  return { message: String(err), detail: {}, digest: null };
}

export async function logEvent(entry: LogEntry): Promise<void> {
  const row = {
    level: entry.level,
    source: entry.source.slice(0, 40),
    message: oneLineError(entry.message),
    path: entry.path?.slice(0, 500) ?? null,
    digest: entry.digest?.slice(0, 100) ?? null,
    user_email: entry.userEmail?.toLowerCase() ?? null,
    detail: scrub(entry.detail ?? {}),
  };
  try {
    const { error } = await createAdminClient().from("app_logs").insert(row);
    if (error) console.error("Couldn't save a log entry:", error.message, row.message);
  } catch (err) {
    console.error("Couldn't save a log entry:", err, row.message);
  }
}
