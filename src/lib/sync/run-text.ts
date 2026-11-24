// Sync runs in plain words, for the Logs page.

import type { SyncRun } from "./status";

export const TRIGGER_LABEL: Record<string, string> = {
  cron: "Every 15 min",
  refresh: "Sync button",
  manual: "Manual",
};

export const STATUS_LABEL: Record<SyncRun["status"], string> = {
  running: "Running",
  success: "Done",
  partial: "Partly done, continues next run",
  failed: "Failed",
};

const COUNT_LABELS: [string, string, string][] = [
  ["deal", "deal", "deals"],
  ["company", "company", "companies"],
  ["contact", "contact", "contacts"],
  ["ticket", "ticket", "tickets"],
  ["call", "call", "calls"],
  ["email", "email", "emails"],
  ["meeting", "meeting", "meetings"],
  ["note", "note", "notes"],
  ["task", "task", "tasks"],
  ["users", "user", "users"],
];

/** "12 deals, 3 calls updated", or "No changes". Counts it doesn't know are listed as they are. */
export function runSummary(counts: Record<string, number> | null | undefined): string {
  const c = counts ?? {};
  const known = new Set(COUNT_LABELS.map(([k]) => k));
  const parts = [
    ...COUNT_LABELS.filter(([k]) => c[k]).map(([k, one, many]) => `${c[k].toLocaleString("en-US")} ${c[k] === 1 ? one : many}`),
    ...Object.entries(c)
      .filter(([k, v]) => !known.has(k) && v)
      .map(([k, v]) => `${k.replace(/_/g, " ")} ${v.toLocaleString("en-US")}`),
  ];
  return parts.length ? `${parts.join(", ")} updated` : "No changes";
}

/** "42s" or "3m 05s"; empty while running. */
export function runTook(r: Pick<SyncRun, "started_at" | "finished_at">): string {
  if (!r.finished_at) return "";
  const s = Math.max(0, Math.round((Date.parse(r.finished_at) - Date.parse(r.started_at)) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}
