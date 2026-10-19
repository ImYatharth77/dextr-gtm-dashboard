"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

function RefreshIcon({ spinning }: { spinning: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={spinning ? { animation: "spin 1s linear infinite" } : undefined}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 4v5h-5" />
    </svg>
  );
}

type Result = { status: string; reason?: string; error?: string };

const SOURCES = [
  { path: "/api/sync/hubspot", name: "HubSpot" },
  { path: "/api/sync/aircall", name: "Aircall" },
];

async function syncOne(path: string): Promise<Result> {
  try {
    const res = await fetch(path, { method: "POST" });
    return (await res.json().catch(() => ({ status: "failed", error: `Error ${res.status}` }))) as Result;
  } catch {
    return { status: "failed", error: "Couldn't reach the server." };
  }
}

/**
 * One button that says when data last synced ("Synced 2:00 PM PT") and pulls the
 * latest from HubSpot and Aircall when clicked. The result shows as a toast.
 */
export function SyncButton({ label, shortLabel, detail, stale }: { label: string; shortLabel: string; detail: string; stale: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [, startTransition] = useTransition();

  // Good news fades away on its own; problems stay until closed.
  useEffect(() => {
    if (!message || message.bad) return;
    const t = setTimeout(() => setMessage(null), 5000);
    return () => clearTimeout(t);
  }, [message]);

  async function refreshNow() {
    setBusy(true);
    setMessage(null);
    try {
      const results = await Promise.all(SOURCES.map((s) => syncOne(s.path)));
      const failed = results.map((r, i) => ({ r, name: SOURCES[i].name })).filter(({ r }) => r.status === "failed");
      if (failed.length) setMessage({ text: failed.map(({ r, name }) => `${name}: ${r.error ?? "the sync failed."}`).join(" "), bad: true });
      else if (results.some((r) => r.status === "partial")) setMessage({ text: "Partly synced. The rest arrives with the next sync." });
      else if (results.every((r) => r.status === "skipped")) setMessage({ text: results[0].reason ?? "Already up to date." });
      else setMessage({ text: "Up to date." });
    } finally {
      setBusy(false);
      startTransition(() => router.refresh());
    }
  }

  return (
    <>
      <button type="button" className={stale ? "sync-button sync-stale" : "sync-button"} onClick={refreshNow} disabled={busy} title={`${detail} Click to refresh now.`}>
        <RefreshIcon spinning={busy} />
        <span className="sync-label">{busy ? "Refreshing…" : label}</span>
        <span className="sync-label-short" aria-hidden="true">
          {busy ? "…" : shortLabel}
        </span>
        <span className="sr-only">{`${detail} Refresh now.`}</span>
      </button>
      <div className="toast-region" role="status" aria-live="polite">
        {message && (
          <div className={message.bad ? "toast toast-bad" : "toast"}>
            <span>{message.text}</span>
            <button type="button" onClick={() => setMessage(null)} aria-label="Dismiss">
              ×
            </button>
          </div>
        )}
      </div>
    </>
  );
}
