"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

function RefreshIcon({ spinning }: { spinning: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={spinning ? { animation: "spin 1s linear infinite" } : undefined}
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 4v5h-5" />
    </svg>
  );
}

type Result = { status: string; reason?: string; error?: string };

// Pulls the latest changes from HubSpot now, then reloads the page's data.
export function RefreshButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [, startTransition] = useTransition();

  async function refreshNow() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/sync/hubspot", { method: "POST" });
      const result = (await res.json().catch(() => ({ status: "failed", error: `Error ${res.status}` }))) as Result;
      if (result.status === "skipped") setMessage({ text: result.reason ?? "Already up to date." });
      else if (result.status === "failed") setMessage({ text: result.error ?? "The sync failed.", bad: true });
      else if (result.status === "partial") setMessage({ text: "Partly synced. The rest arrives with the next sync." });
      else setMessage({ text: "Up to date." });
    } catch {
      setMessage({ text: "Couldn't reach the server.", bad: true });
    } finally {
      setBusy(false);
      startTransition(() => router.refresh());
    }
  }

  return (
    <>
      <button
        type="button"
        className="btn btn-outline"
        onClick={refreshNow}
        disabled={busy}
        aria-label="Refresh data from HubSpot now"
      >
        <RefreshIcon spinning={busy} />
        {busy ? "Refreshing…" : "Refresh now"}
      </button>
      <span role="status" aria-live="polite" className={message?.bad ? "error-text small" : "muted small"}>
        {message?.text}
      </span>
    </>
  );
}
