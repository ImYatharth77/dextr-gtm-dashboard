"use client";

import { useEffect } from "react";
import { reportBrowserError } from "@/lib/report-error";

// Shown inside the dashboard (nav still visible) when a screen fails to load,
// for example if Supabase or HubSpot data can't be read for a moment.
export default function DashboardError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
    // Server errors are logged where they happen; this adds what the person saw.
    reportBrowserError(error, { kind: "error screen", digest: error.digest });
  }, [error]);

  return (
    <section className="section" style={{ maxWidth: 640 }}>
      <h1>This screen couldn&apos;t load</h1>
      <p className="muted">
        Something went wrong reading the dashboard&apos;s data. It&apos;s usually a brief connection problem, so trying
        again normally works.
      </p>
      {error.digest && <p className="muted small">Reference: {error.digest}</p>}
      <div>
        <button type="button" className="btn btn-primary" onClick={() => retry()}>
          Try again
        </button>
      </div>
    </section>
  );
}
