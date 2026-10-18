"use client";

import { Fragment, useState, useTransition } from "react";
import { formatPacificDateTime } from "@/lib/time/pacific";
import { writeTestEntry } from "./actions";

export type LogRow = { id: number; at: string; level: "error" | "warn" | "info"; source: string; message: string; path: string | null; digest: string | null; user_email: string | null; detail: Record<string, unknown> };
export type RunRow = { id: number; source: string; trigger: string; status: string; started_at: string; finished_at: string | null; counts: Record<string, number>; error: string | null };
export type Scheduler = {
  jobs: { name: string; schedule: string; active: boolean }[];
  runs: { name: string; status: string; message: string | null; start_time: string; end_time: string | null }[];
  calls: { id: number; status_code: number | null; timed_out: boolean | null; error: string | null; body: string | null; created: string }[];
};

const LEVEL_STYLE: Record<LogRow["level"], { background: string; color: string }> = {
  error: { background: "#f3e1df", color: "#5a1f14" },
  warn: { background: "#fbe7c6", color: "#4a2a0e" },
  info: { background: "var(--sky)", color: "#102a4c" },
};
const DAY = 86_400_000;

const when = (iso: string) => `${formatPacificDateTime(iso)} PT`;
const ago = (iso: string, now: string) => {
  const m = Math.round((Date.parse(now) - Date.parse(iso)) / 60_000);
  return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

/** One entry as plain text, ready to paste into a chat or a ticket. */
function asText(l: LogRow): string {
  return [
    `[${l.level.toUpperCase()}] ${when(l.at)} (${l.at}) · ${l.source}${l.path ? ` · ${l.path}` : ""}`,
    l.message,
    l.digest ? `digest: ${l.digest}` : null,
    l.user_email ? `user: ${l.user_email}` : null,
    Object.keys(l.detail ?? {}).length ? JSON.stringify(l.detail, null, 2) : null,
  ]
    .filter(Boolean)
    .join("\n");
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-outline"
      style={{ minHeight: 36, padding: "4px 14px", fontSize: 13 }}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}

export function LogsView(props: { logs: LogRow[]; logsError: string | null; runs: RunRow[]; scheduler: Scheduler | null; schedulerError: string | null; now: string }) {
  const [level, setLevel] = useState<"all" | LogRow["level"]>("all");
  const [source, setSource] = useState("all");
  const [open, setOpen] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const nowMs = Date.parse(props.now);

  const shown = props.logs.filter((l) => (level === "all" || l.level === level) && (source === "all" || l.source === source));
  const sources = [...new Set(props.logs.map((l) => l.source))].sort();
  const lastGood = (s: string) => props.runs.find((r) => r.source === s && (r.status === "success" || r.status === "partial"));
  const stuck = props.runs.filter((r) => r.status === "running" && nowMs - Date.parse(r.started_at) > 10 * 60_000);
  const errors24 = props.logs.filter((l) => l.level === "error" && nowMs - Date.parse(l.at) < DAY).length;
  const badCalls = (props.scheduler?.calls ?? []).filter((c) => nowMs - Date.parse(c.created) < DAY && (c.timed_out || !c.status_code || c.status_code >= 300));
  const badRuns = (props.scheduler?.runs ?? []).filter((r) => r.status !== "succeeded" && r.status !== "running");

  const health: { label: string; value: string; bad: boolean }[] = [
    ...["hubspot", "aircall"].map((s) => {
      const r = lastGood(s);
      const at = r?.finished_at;
      return { label: `${s === "hubspot" ? "HubSpot" : "Aircall"} last synced`, value: at ? ago(at, props.now) : "Never", bad: !at || nowMs - Date.parse(at) > 45 * 60_000 };
    }),
    { label: "App errors, last 24 h", value: String(errors24), bad: errors24 > 0 },
    { label: "Scheduler calls failing, last 24 h", value: props.scheduler ? String(badCalls.length) : "–", bad: badCalls.length > 0 },
    { label: "Syncs stuck running", value: String(stuck.length), bad: stuck.length > 0 },
  ];

  return (
    <>
      <section className="section">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
          <h1>Logs</h1>
          <span className="muted small">Only you can see this page. Logs older than 30 days are deleted. All times Pacific.</span>
        </div>
        <div className="stat-row">
          {health.map((h) => (
            <div key={h.label} className="stat" style={h.bad ? { background: "#fbe7c6" } : undefined}>
              <div className="stat-label">{h.label}</div>
              <div className={h.bad ? "stat-value warn" : "stat-value"}>{h.value}</div>
            </div>
          ))}
        </div>
      </section>

      <section className="section">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <h2>Errors and warnings</h2>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <div role="group" aria-label="Level" className="chip-row">
              {(["all", "error", "warn", "info"] as const).map((k) => (
                <button key={k} type="button" className="chip" aria-pressed={level === k} onClick={() => setLevel(k)}>
                  {k === "all" ? "All" : k === "error" ? "Errors" : k === "warn" ? "Warnings" : "Info"}
                </button>
              ))}
            </div>
            <select className="input" aria-label="Source" style={{ width: "auto", minHeight: 40 }} value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="all">All sources</option>
              {sources.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <CopyButton text={shown.map(asText).join("\n\n---\n\n")} label={`Copy ${shown.length} shown`} />
            <button type="button" className="btn btn-outline" style={{ minHeight: 36, fontSize: 13 }} disabled={pending} onClick={() => start(() => writeTestEntry())}>
              {pending ? "Writing…" : "Write a test entry"}
            </button>
          </div>
        </div>
        {props.logsError ? (
          <p className="notice">{props.logsError}</p>
        ) : shown.length === 0 ? (
          <p className="muted">Nothing logged{level !== "all" || source !== "all" ? " with these filters" : " yet"}. Errors anywhere in the dashboard show up here.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Level</th>
                  <th>Source</th>
                  <th>Message</th>
                  <th>Where</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((l) => (
                  <Fragment key={l.id}>
                    <tr onClick={() => setOpen(open === l.id ? null : l.id)} style={{ cursor: "pointer" }} aria-expanded={open === l.id}>
                      <td style={{ whiteSpace: "nowrap" }}>{when(l.at)}</td>
                      <td>
                        <span className="pill" style={LEVEL_STYLE[l.level]}>
                          {l.level}
                        </span>
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>{l.source}</td>
                      <td style={{ overflowWrap: "anywhere", minWidth: 280 }}>{l.message}</td>
                      <td className="muted small" style={{ overflowWrap: "anywhere" }}>
                        {l.path}
                        {l.user_email ? ` · ${l.user_email}` : ""}
                      </td>
                    </tr>
                    {open === l.id && (
                      <tr>
                        <td colSpan={5} style={{ background: "var(--surface-tint)" }}>
                          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
                            <CopyButton text={asText(l)} />
                          </div>
                          <pre style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 12, fontFamily: "ui-monospace, Menlo, monospace" }}>{asText(l)}</pre>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="section">
        <h2>Sync runs</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Started</th>
                <th>Source</th>
                <th>How</th>
                <th>Result</th>
                <th>Took</th>
                <th>Counts</th>
              </tr>
            </thead>
            <tbody>
              {props.runs.map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: "nowrap" }}>{when(r.started_at)}</td>
                  <td>{r.source}</td>
                  <td>{r.trigger}</td>
                  <td className={r.status === "failed" || stuck.includes(r) ? "warn" : undefined}>
                    {stuck.includes(r) ? "stuck running" : r.status}
                    {r.error && <div className="small">{r.error}</div>}
                  </td>
                  <td>{r.finished_at ? `${Math.round((Date.parse(r.finished_at) - Date.parse(r.started_at)) / 1000)}s` : ""}</td>
                  <td className="muted small" style={{ overflowWrap: "anywhere" }}>
                    {Object.entries(r.counts ?? {})
                      .filter(([, v]) => v)
                      .map(([k, v]) => `${k} ${v}`)
                      .join(", ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="section">
        <h2>Scheduler</h2>
        {!props.scheduler ? (
          <p className="notice">Couldn&apos;t read the scheduler: {props.schedulerError}. Run supabase/migrations/20261016090000_app_logs.sql if you haven&apos;t.</p>
        ) : (
          <>
            <p className="muted small">
              Jobs: {props.scheduler.jobs.map((j) => `${j.name} (${j.schedule}${j.active ? "" : ", paused"})`).join(", ")}. Failed scheduler runs in the
              last 24 h: {badRuns.length}.
            </p>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Called at</th>
                    <th>App answered</th>
                    <th>Answer</th>
                  </tr>
                </thead>
                <tbody>
                  {props.scheduler.calls.map((c) => {
                    const bad = c.timed_out || !c.status_code || c.status_code >= 300;
                    return (
                      <tr key={c.id}>
                        <td style={{ whiteSpace: "nowrap" }}>{when(c.created)}</td>
                        <td className={bad ? "warn" : undefined}>{c.timed_out ? "Timed out" : (c.status_code ?? "No answer")}</td>
                        <td className="muted small" style={{ overflowWrap: "anywhere" }}>
                          {c.error ?? c.body}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {badRuns.length > 0 && (
              <ul className="small">
                {badRuns.slice(0, 10).map((r) => (
                  <li key={r.start_time + r.name}>
                    {when(r.start_time)} · {r.name} · {r.status}: {r.message}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </>
  );
}
