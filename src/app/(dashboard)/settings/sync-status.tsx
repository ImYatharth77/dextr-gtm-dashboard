import { recentRuns, type SyncRun } from "@/lib/sync/status";
import { formatPacificDateTime } from "@/lib/time/pacific";

const TRIGGER: Record<SyncRun["trigger"], string> = {
  cron: "Every 15 min",
  refresh: "Refresh now",
  manual: "Manual",
};

const STATUS: Record<SyncRun["status"], { label: string; className?: string }> = {
  running: { label: "Running" },
  success: { label: "Done" },
  partial: { label: "Partly done, continues next run" },
  failed: { label: "Failed", className: "error-text" },
};

const COUNT_LABELS: [string, string, string][] = [
  ["deal", "deal", "deals"],
  ["company", "company", "companies"],
  ["contact", "contact", "contacts"],
  ["call", "call", "calls"],
  ["email", "email", "emails"],
  ["meeting", "meeting", "meetings"],
  ["note", "note", "notes"],
  ["task", "task", "tasks"],
  ["users", "user", "users"],
];

function summary(counts: Record<string, number>) {
  const parts = COUNT_LABELS.filter(([k]) => counts[k]).map(
    ([k, one, many]) => `${counts[k].toLocaleString("en-US")} ${counts[k] === 1 ? one : many}`,
  );
  return parts.length ? `${parts.join(", ")} updated` : "No changes";
}

function seconds(run: SyncRun) {
  if (!run.finished_at) return "";
  const s = Math.round((Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000);
  return `${s}s`;
}

const SOURCE_TEXT: Record<string, { title: string; intro: string; table: string }> = {
  hubspot: {
    title: "HubSpot sync",
    intro: "HubSpot is copied into the dashboard every 15 minutes, and whenever someone presses Refresh now. Each run only picks up what changed since the last one.",
    table: "20261016010000_hubspot_sync.sql",
  },
  aircall: {
    title: "Aircall sync",
    intro: "Aircall calls are copied every 15 minutes (two minutes after HubSpot) and whenever someone presses Refresh now. Each run re-reads the last day of calls so ended calls, tags and notes are picked up.",
    table: "20261016030000_aircall_sync.sql",
  },
};

export async function SyncStatus({ source }: { source: "hubspot" | "aircall" }) {
  const text = SOURCE_TEXT[source];
  let runs: SyncRun[];
  try {
    runs = await recentRuns(source, 10);
  } catch {
    return (
      <div className="section card">
        <h2>{text.title}</h2>
        <p className="notice">
          The sync tables aren&apos;t set up yet. Run supabase/migrations/{text.table} in the Supabase SQL editor.
        </p>
      </div>
    );
  }
  return (
    <div className="section card">
      <h2>{text.title}</h2>
      <p className="muted">{text.intro}</p>
      {runs.length === 0 ? (
        <p className="notice">No syncs yet. Press Refresh now at the top of the page to run the first one.</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Started (PT)</th>
                <th>How</th>
                <th>Result</th>
                <th>What changed</th>
                <th style={{ textAlign: "right" }}>Took</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id}>
                  <td>{formatPacificDateTime(run.started_at)}</td>
                  <td>{TRIGGER[run.trigger]}</td>
                  <td className={STATUS[run.status].className}>
                    {STATUS[run.status].label}
                    {run.error && <div className="small">{run.error}</div>}
                  </td>
                  <td className="muted">{run.status === "running" ? "" : summary(run.counts)}</td>
                  <td style={{ textAlign: "right" }}>{seconds(run)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
