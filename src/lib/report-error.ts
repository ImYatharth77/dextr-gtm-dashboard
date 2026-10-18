// Sends an error seen in someone's browser to the Logs page. Best effort:
// each distinct message is sent once per page load, and failures are ignored.

const sent = new Set<string>();

export function reportBrowserError(err: unknown, extra: { kind: string; digest?: string } = { kind: "error" }) {
  try {
    const message = err instanceof Error ? err.message : typeof err === "string" ? err : JSON.stringify(err);
    if (!message || sent.has(message) || sent.size > 20) return;
    sent.add(message);
    const body = JSON.stringify({
      message: message.slice(0, 2000),
      stack: err instanceof Error ? err.stack?.slice(0, 4000) : undefined,
      path: window.location.pathname + window.location.search,
      digest: extra.digest,
      kind: extra.kind,
      userAgent: navigator.userAgent,
    });
    if (!navigator.sendBeacon?.("/api/logs", new Blob([body], { type: "application/json" }))) {
      void fetch("/api/logs", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
    }
  } catch {
    // Reporting must never break the page.
  }
}
