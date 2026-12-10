"use client";

import Link from "next/link";
import { Fragment, useState, useTransition } from "react";
import { oneLineError } from "@/lib/error-text";
import { runSummary, runTook, STATUS_LABEL, TRIGGER_LABEL } from "@/lib/sync/run-text";
import { formatPacificDateTime } from "@/lib/time/pacific";
import { mb, MIN_SNAPSHOT_DAYS, summarizeUsage, type Usage } from "@/lib/usage";
import { writeTestEntry } from "./actions";

export type LogRow = { id: number; at: string; level: "error" | "warn" | "info"; source: string; message: string; path: string | null; digest: string | null; user_email: string | null; detail: Record<string, unknown> };
export type RunRow = { id: number; source: string; trigger: string; status: string; started_at: string; finished_at: string | null; counts: Record<string, number>; error: string | null };
export type Scheduler = {
  jobs: { name: string; schedule: string; active: boolean }[];
  runs: { name: string; status: string; message: string | null; start_time: string; end_time: string | null }[];
  calls: { id: number; status_code: number | null; timed_out: boolean | null; error: string | null; body: string | null; created: string }[];
};

const LEVEL_STYLE: Record<LogRow["level"], { background: string; color: string }> = {
  error: { background: "var(--bad-bg)", color: "var(--bad-ink)" },
  warn: { background: "var(--level-1-bg)", color: "var(--level-1-ink)" },
  info: { background: "var(--sky)", color: "#102a4c" },
};
const DAY = 86_400_000;
const WINDOWS = [
  ["day", "Last 24 hours", DAY],
  ["week", "Last 7 days", 7 * DAY],
  ["all", "Last 30 days", Infinity],
] as const;
const SOURCE_NAME: Record<string, string> = { hubspot: "HubSpot", aircall: "Aircall", linkedin: "LinkedIn" };

/** A page in the dashboard an entry came from, as a link; API routes and other text stay plain. */
function PageLink({ path }: { path: string | null }) {
  if (!path) return null;
  const page = path.split("?")[0];
  if (!page.startsWith("/") || page.startsWith("/api/") || page.startsWith("//")) return <>{path}</>;
  return (
    <Link href={path} onClick={(e) => e.stopPropagation()}>
      {path}
    </Link>
  );
}

const when = (iso: string) => `${formatPacificDateTime(iso)} PT`;
const ago = (iso: string, now: string) => {
  const m = Math.round((Date.parse(now) - Date.parse(iso)) / 60_000);
  return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

/** One entry as plain text, ready to paste into a chat or a ticket. */
function asText(l: LogRow): string {
  return [
    `[${l.level.toUpperCase()}] ${when(l.at)} (${l.at}) · ${l.source}${l.path ? ` · ${l.path}` : ""}`,
    oneLineError(l.message),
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

const BAR = { ok: "var(--teal)", warn: "var(--level-1-edge)", alarm: "var(--level-3-edge)" };

function UsagePanel({ usage }: { usage: Usage | null }) {
  if (!usage) {
    return (
      <section className="section" id="usage">
        <h2>Usage</h2>
        <p className="notice">The usage meter isn&apos;t set up yet. Run supabase/migrations/20261016100000_usage.sql in the Supabase SQL editor.</p>
      </section>
    );
  }
  const u = summarizeUsage(usage);
  const pct = Math.round(u.share * 100);
  const since = [...usage.snapshots].sort((a, b) => a.day.localeCompare(b.day))[0]?.day;
  return (
    <section className="section" id="usage">
      <h2>Usage</h2>
      {u.warnings.map((w) => (
        <p key={w} className="notice" style={u.level === "alarm" || u.share >= 1 ? { background: "var(--bad-bg)", borderColor: "var(--bad-edge)", color: "var(--bad-ink)" } : undefined}>
          {w}
        </p>
      ))}
      <div>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
          <strong>
            Database: {mb(usage.db_bytes)} of {mb(usage.limit_bytes)} ({pct}%)
          </strong>
          <span className="muted small">Supabase Free Plan. At 500 MB it turns read-only.</span>
        </div>
        <div className="bar" style={{ height: 12 }} role="img" aria-label={`Database ${pct}% full`}>
          <span style={{ width: `${Math.min(100, pct)}%`, background: BAR[u.level] }} />
        </div>
      </div>
      <div className="stat-row">
        <div className="stat">
          <div className="stat-label">Growth per month</div>
          <div className="stat-value">{mb(u.growthPerMonth)}</div>
          <div className="muted small">{u.growthMeasured ? "Measured from daily snapshots" : `Estimated from the last 30 days; measured once ${MIN_SNAPSHOT_DAYS} days of snapshots exist${since ? ` (since ${since})` : ""}`}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Full in about</div>
          <div className={u.monthsLeft !== null && u.monthsLeft < 3 ? "stat-value warn" : "stat-value"}>
            {u.monthsLeft === null ? "Not growing" : u.monthsLeft >= 24 ? "2+ years" : `${Math.max(0, Math.round(u.monthsLeft))} months`}
          </div>
          <div className="muted small">At the current pace</div>
        </div>
        <div className="stat">
          <div className="stat-label">Warn at</div>
          <div className="stat-value">350 MB</div>
          <div className="muted small">70% full; alarm at 90%</div>
        </div>
      </div>
      <div className="table-scroll">
        <table className="num-table">
          <thead>
            <tr>
              <th>Biggest tables</th>
              <th>Size</th>
              <th>Rows (about)</th>
            </tr>
          </thead>
          <tbody>
            {usage.tables.slice(0, 6).map((t) => (
              <tr key={t.name}>
                <td>{t.name}</td>
                <td>{mb(t.bytes)}</td>
                <td>{t.rows.toLocaleString("en-US")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Two limits can&apos;t be read from here; check them monthly. Supabase egress (5 GB a month on Free) is under{" "}
        <a href="https://supabase.com/dashboard/org/_/usage" target="_blank" rel="noreferrer">
          Organization &gt; Usage
        </a>
        . Vercel&apos;s limits (Active CPU 4 hours, 1 million function calls a month on Hobby) are on the project&apos;s{" "}
        <a href="https://vercel.com/dextr-ai1/~/usage" target="_blank" rel="noreferrer">
          Usage tab
        </a>
        . Upgrade when either passes 70%.
      </p>
    </section>
  );
}

export function LogsView(props: { logs: LogRow[]; logsError: string | null; runs: RunRow[]; scheduler: Scheduler | null; schedulerError: string | null; usage: Usage | null; chat: { questions: number; people: number } | null; now: string }) {
  const [level, setLevel] = useState<"all" | LogRow["level"]>("all");
  const [source, setSource] = useState("all");
  const [windowKey, setWindowKey] = useState<(typeof WINDOWS)[number][0]>("all");
  const [open, setOpen] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const nowMs = Date.parse(props.now);

  const span = WINDOWS.find((w) => w[0] === windowKey)![2];
  const shown = props.logs.filter((l) => (level === "all" || l.level === level) && (source === "all" || l.source === source) && nowMs - Date.parse(l.at) < span);
  const sources = [...new Set(props.logs.map((l) => l.source))].sort();
  const lastGood = (s: string) => props.runs.find((r) => r.source === s && (r.status === "success" || r.status === "partial"));
  const stuck = props.runs.filter((r) => r.status === "running" && nowMs - Date.parse(r.started_at) > 10 * 60_000);
  const errors24 = props.logs.filter((l) => l.level === "error" && nowMs - Date.parse(l.at) < DAY).length;
  const badCalls = (props.scheduler?.calls ?? []).filter((c) => nowMs - Date.parse(c.created) < DAY && (c.timed_out || !c.status_code || c.status_code >= 300));
  const badRuns = (props.scheduler?.runs ?? []).filter((r) => r.status !== "succeeded" && r.status !== "running");

  const health: { label: string; value: string; bad: boolean; show?: () => void }[] = [
    ...["hubspot", "aircall"].map((s) => {
      const r = lastGood(s);
      const at = r?.finished_at;
      return { label: `${s === "hubspot" ? "HubSpot" : "Aircall"} last synced`, value: at ? ago(at, props.now) : "Never", bad: !at || nowMs - Date.parse(at) > 45 * 60_000 };
    }),
    {
      label: "App errors, last 24 h",
      value: String(errors24),
      bad: errors24 > 0,
      show: () => {
        setLevel("error");
        setWindowKey("day");
        setSource("all");
        document.getElementById("errors")?.scrollIntoView();
      },
    },
    { label: "Scheduler calls failing, last 24 h", value: props.scheduler ? String(badCalls.length) : "–", bad: badCalls.length > 0 },
    { label: "Syncs stuck running", value: String(stuck.length), bad: stuck.length > 0 },
    ...(props.chat ? [{ label: "Assistant questions, last 24 h", value: `${props.chat.questions} from ${props.chat.people} ${props.chat.people === 1 ? "person" : "people"}`, bad: false }] : []),
    ...(props.usage
      ? [{ label: "Database used", value: `${Math.round((props.usage.db_bytes / props.usage.limit_bytes) * 100)}% of 500 MB`, bad: props.usage.db_bytes / props.usage.limit_bytes >= 0.7 }]
      : []),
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
            <div key={h.label} className="stat" style={h.bad ? { background: "var(--level-1-bg)" } : undefined}>
              <div className="stat-label">{h.label}</div>
              <div className={h.bad ? "stat-value warn" : "stat-value"}>{h.value}</div>
              {h.bad && h.show && (
                <button type="button" className="btn-link small" style={{ alignSelf: "flex-start", padding: 0 }} onClick={h.show}>
                  Show them
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      <UsagePanel usage={props.usage} />

      <section className="section" id="errors">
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
            <select className="input" aria-label="When" style={{ width: "auto", minHeight: 40 }} value={windowKey} onChange={(e) => setWindowKey(e.target.value as typeof windowKey)}>
              {WINDOWS.map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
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
          <p className="muted">Nothing logged{level !== "all" || source !== "all" || windowKey !== "all" ? " with these filters" : " yet"}. Errors anywhere in the dashboard show up here.</p>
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
                      <td style={{ overflowWrap: "anywhere", minWidth: 280 }}>{oneLineError(l.message)}</td>
                      <td className="muted small" style={{ overflowWrap: "anywhere" }}>
                        <PageLink path={l.path} />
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

      <section className="section" id="syncs">
        <div className="card-head">
          <h2>Sync history</h2>
          <span className="muted small">The latest {props.runs.length} runs</span>
        </div>
        <p className="muted small">
          HubSpot is copied every 15 minutes and Aircall two minutes after, plus whenever someone presses the sync time at the top. Each HubSpot run picks up what changed since the last one; each Aircall run re-reads the last day of calls so ended calls, tags and notes are picked up.
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Started</th>
                <th>Source</th>
                <th>How</th>
                <th>Result</th>
                <th>What changed</th>
                <th style={{ textAlign: "right" }}>Took</th>
              </tr>
            </thead>
            <tbody>
              {props.runs.map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: "nowrap" }}>{when(r.started_at)}</td>
                  <td>{SOURCE_NAME[r.source] ?? r.source}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{TRIGGER_LABEL[r.trigger] ?? r.trigger}</td>
                  <td className={r.status === "failed" || stuck.includes(r) ? "warn" : undefined}>
                    {stuck.includes(r) ? "Stuck running" : (STATUS_LABEL[r.status as keyof typeof STATUS_LABEL] ?? r.status)}
                    {r.error && <div className="small">{oneLineError(r.error)}</div>}
                  </td>
                  <td className="muted small" style={{ overflowWrap: "anywhere" }}>
                    {r.status === "running" ? "" : runSummary(r.counts)}
                  </td>
                  <td style={{ textAlign: "right" }}>{runTook(r)}</td>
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
