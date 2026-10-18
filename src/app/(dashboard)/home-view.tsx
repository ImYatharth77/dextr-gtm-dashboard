"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { duration } from "@/lib/format";

export type PeriodKey = "today" | "week" | "month" | "custom";

const MAX_DAYS = 366;

export type RepRow = {
  ownerId: number;
  name: string;
  calls: number | null; // null until Aircall is connected
  connected: number | null;
  talk: number | null; // seconds; null until Aircall is connected
  qualified: number;
  demosScheduled: number;
  demosHeld: number;
  closed: number;
};

export type PeriodData = {
  label: string; // "today", "this week", "October to date"
  totals: { calls: number | null; connected: number | null; talk: number | null; qualified: number; demosScheduled: number; demosHeld: number; closed: number; acvClosed: number };
  reps: RepRow[];
  funnel: { step: string; from: number | null; to: number | null; actual: number | null; baseline: number }[];
};

export type RevenueRow = { name: string; ramp: string; target: number | null; closed: number; expected: number; ceiling: number };

const n = (x: number | null) => (x === null ? "–" : x.toLocaleString("en-US"));
const money = (x: number) => `$${Math.round(x).toLocaleString("en-US")}`;
const pct = (a: number, b: number | null) => (b ? `${Math.round((a / b) * 100)}%` : "");
const rate = (r: number | null) => (r === null ? "–" : `${Math.round(r * 1000) / 10}%`);

const SORTS: { key: keyof RepRow; label: string }[] = [
  { key: "calls", label: "Attempted" },
  { key: "connected", label: "Connected" },
  { key: "talk", label: "Talk time" },
  { key: "qualified", label: "Qualified" },
  { key: "closed", label: "Closed" },
];

const dur = (x: number | null) => (x === null ? "–" : duration(x));

function daysBetween(from: string, to: string): number {
  return Math.round((Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10)) - Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10))) / 86_400_000) + 1;
}

// Two date boxes for a custom range. Applying it reloads Home's numbers for
// those Pacific days through the address (?from=…&to=…), so it can be shared.
function CustomRange({ today, initial, onCancel }: { today: string; initial: { from: string; to: string } | null; onCancel?: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [from, setFrom] = useState(initial?.from ?? `${today.slice(0, 8)}01`);
  const [to, setTo] = useState(initial?.to ?? today);
  const problem = !from || !to ? "Choose both dates." : to < from ? "The end date is before the start date." : daysBetween(from, to) > MAX_DAYS ? `Choose ${MAX_DAYS} days or fewer.` : null;
  return (
    <form
      className="custom-range"
      onSubmit={(e) => {
        e.preventDefault();
        if (problem) return;
        startTransition(() => router.push(`/?from=${from}&to=${to}`, { scroll: false }));
      }}
    >
      <div className="field">
        <label htmlFor="range-from">From</label>
        <input id="range-from" type="date" className="input" value={from} max={today} onChange={(e) => setFrom(e.target.value)} required />
      </div>
      <div className="field">
        <label htmlFor="range-to">To</label>
        <input id="range-to" type="date" className="input" value={to} max={today} onChange={(e) => setTo(e.target.value)} required />
      </div>
      <button type="submit" className="btn btn-primary" disabled={pending || Boolean(problem)}>
        {pending ? "Loading…" : "Apply"}
      </button>
      {onCancel && (
        <button type="button" className="btn-link" onClick={onCancel}>
          Cancel
        </button>
      )}
      <span className={problem ? "error-text small" : "muted small"} aria-live="polite" style={{ flexBasis: "100%" }}>
        {problem ?? "Whole days, midnight to midnight Pacific. Up to a year."}
      </span>
    </form>
  );
}

export function HomeView(props: {
  today: string;
  periods: Partial<Record<PeriodKey, PeriodData>>;
  custom: { from: string; to: string } | null;
  customInvalid: boolean;
  monthName: string;
  aircallConnected: boolean;
  dataCheck: string[];
  revenue: RevenueRow[];
  company: { target: number; closed: number; expected: number };
}) {
  const [period, setPeriod] = useState<PeriodKey>(props.custom ? "custom" : "month");
  const [picking, setPicking] = useState(props.customInvalid);
  const router = useRouter();
  const [clearing, startClearing] = useTransition();
  const [sort, setSort] = useState<keyof RepRow>(props.aircallConnected ? "calls" : "qualified");
  const d = props.periods[period] ?? props.periods.month!;
  const reps = [...d.reps].sort((a, b) => ((b[sort] as number | null) ?? -1) - ((a[sort] as number | null) ?? -1) || a.name.localeCompare(b.name));
  const t = d.totals;
  const tiles: [string, string][] = [
    ["Calls attempted", n(t.calls)],
    ["Connected", n(t.connected)],
    ["Talk time", dur(t.talk)],
    ["Qualified opps", n(t.qualified)],
    ["Demos scheduled", n(t.demosScheduled)],
    ["Demos held", n(t.demosHeld)],
    ["Deals closed", n(t.closed)],
    ["ACV closed", money(t.acvClosed)],
  ];

  return (
    <>
      <section className="section" style={{ gap: 16 }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
          <h1>Team activity</h1>
          <div role="group" aria-label="Period" className="chip-row">
            {(
              [
                ["today", "Today"],
                ["week", "This week"],
                ["month", "This month"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className="chip"
                aria-pressed={period === k}
                onClick={() => {
                  setPeriod(k);
                  setPicking(false);
                }}
              >
                {label}
              </button>
            ))}
            <span className={props.custom ? "chip-group" : undefined}>
              <button
                type="button"
                className="chip"
                aria-pressed={period === "custom"}
                aria-expanded={picking}
                onClick={() => {
                  if (props.custom) setPeriod("custom");
                  setPicking(true);
                }}
              >
                {props.custom ? props.periods.custom?.label : "Custom range"}
              </button>
              {props.custom && (
                <button
                  type="button"
                  className="chip chip-clear"
                  aria-pressed={period === "custom"}
                  aria-label="Clear custom range"
                  title="Clear custom range"
                  disabled={clearing}
                  onClick={() => startClearing(() => router.push("/", { scroll: false }))}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              )}
            </span>
          </div>
        </div>
        {picking && <CustomRange today={props.today} initial={props.custom} onCancel={() => setPicking(false)} />}
        {props.customInvalid && (
          <p className="notice small" role="status">
            Those dates aren&apos;t a range Home can show (the end must be on or after the start, up to a year apart), so
            this month is shown instead.
          </p>
        )}
        <div className="stat-row" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(128px, 1fr))" }}>
          {tiles.map(([label, value]) => (
            <div key={label} className="stat">
              <div className="stat-label">{label}</div>
              <div className="stat-value" style={{ fontSize: "clamp(20px, 1.9vw, 26px)", whiteSpace: "nowrap" }}>{value}</div>
            </div>
          ))}
        </div>
        <p className="muted small">
          Today, this week (Sunday to Saturday), this month and custom ranges run midnight to midnight Pacific time, whatever time zone the
          rep works in. Call numbers count reps only{props.aircallConnected ? "" : " and appear once Aircall is connected"}. Deal numbers form a funnel: each deal counts at the
          furthest stage it reached in the period and at every stage before it, so qualified opps are never fewer than demos
          scheduled. Moving a deal back and forward again doesn&apos;t count, nor does a stage the deal left within 5 minutes.
          They include enterprise and leadership-owned deals. Every answered call counts as
          connected for now, voicemails included. Talk time adds up outbound calls from when they were answered to when they
          ended, so ringing isn&apos;t counted but voicemails left are.
        </p>
      </section>

      {props.dataCheck.length > 0 && (
        <section className="notice" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 16px" }}>
          <div style={{ fontWeight: 600, color: "var(--warn-title)" }}>Data check</div>
          <div>{props.dataCheck.join(" ")}</div>
          <Link href="/activity" style={{ marginLeft: "auto", fontWeight: 500 }}>
            See details
          </Link>
        </section>
      )}

      <section className="section">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
          <h2>Calling leaderboard, {d.label}</h2>
          <div role="group" aria-label="Sort by" className="chip-row" style={{ alignItems: "center" }}>
            <span className="muted small" style={{ marginRight: 4 }}>
              Sort by
            </span>
            {SORTS.map((s) => (
              <button key={s.key} type="button" className="chip" aria-pressed={sort === s.key} onClick={() => setSort(s.key)}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className="table-scroll">
          <table className="num-table">
            <thead>
              <tr>
                <th>Rep</th>
                <th>Attempted</th>
                <th>Connected</th>
                <th>Connect rate</th>
                <th>Talk time</th>
                <th>Qualified opps</th>
                <th>Demos scheduled</th>
                <th>Demos held</th>
                <th>Closed</th>
              </tr>
            </thead>
            <tbody>
              {reps.map((r, i) => (
                <tr key={r.ownerId}>
                  <td>
                    <span className="muted" style={{ display: "inline-block", width: 22 }}>
                      {i + 1}
                    </span>
                    <span style={{ fontWeight: 500 }}>{r.name}</span>
                  </td>
                  <td>{n(r.calls)}</td>
                  <td>{n(r.connected)}</td>
                  <td>{r.calls ? rate((r.connected ?? 0) / r.calls) : "–"}</td>
                  <td>{dur(r.talk)}</td>
                  <td>{r.qualified}</td>
                  <td>{r.demosScheduled}</td>
                  <td>{r.demosHeld}</td>
                  <td className="strong">{r.closed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">Alex Woolsey and leadership-owned deals are left off this table.</p>
      </section>

      <section className="section">
        <h2>Team funnel vs baseline, {d.label}</h2>
        <div className="table-scroll">
          <table className="num-table">
            <thead>
              <tr>
                <th>Step</th>
                <th>Reached step</th>
                <th>Went on</th>
                <th>Didn&apos;t move on</th>
                <th>Actual</th>
                <th>Baseline</th>
                <th className="left">Status</th>
              </tr>
            </thead>
            <tbody>
              {d.funnel.map((f) => {
                const below = f.actual !== null && f.actual < f.baseline;
                return (
                  <tr key={f.step}>
                    <td>{f.step}</td>
                    <td>{n(f.from)}</td>
                    <td>{n(f.to)}</td>
                    <td className={f.from !== null && f.to !== null && f.from - f.to > 0 ? "warn" : undefined}>{f.from === null || f.to === null ? "–" : n(Math.max(0, f.from - f.to))}</td>
                    <td className="strong">{rate(f.actual)}</td>
                    <td className="muted">{rate(f.baseline)}</td>
                    <td className="left" style={below ? { color: "var(--bad)", fontWeight: 600 } : { color: "var(--good)" }}>
                      {f.actual === null ? <span className="muted">Not enough data yet</span> : below ? "Below baseline" : "On or above"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          Reps only. Each deal counts at the furthest step it reached in the period and at every step before it, so a deal
          booked for a demo today counts as a qualified opp today too. &ldquo;Didn&apos;t move on&rdquo; is how many reached a step
          but not the next one in the period. Baselines are set in Settings.
        </p>
      </section>

      <section className="section">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
          <h2>Revenue vs ramp target, {props.monthName}</h2>
          <div className="muted">
            Company: <strong style={{ color: "var(--ink)" }}>{money(props.company.closed)}</strong> closed,{" "}
            <strong style={{ color: "var(--ink)" }}>{money(props.company.expected)}</strong> expected, of {money(props.company.target)} target.{" "}
            <Link href="/pipeline">See the forecast</Link>
          </div>
        </div>
        <div className="table-scroll">
          <table className="num-table">
            <thead>
              <tr>
                <th>Rep</th>
                <th className="left">Ramp month</th>
                <th>{props.monthName} target</th>
                <th>Closed</th>
                <th className="left" style={{ minWidth: 180 }}>
                  Closed vs target
                </th>
                <th>Expected</th>
                <th>Ceiling</th>
              </tr>
            </thead>
            <tbody>
              {props.revenue.map((v) => {
                const share = v.target ? Math.min(v.closed / v.target, 1) : 0;
                const low = v.target ? v.expected / v.target < 0.25 : false;
                return (
                  <tr key={v.name}>
                    <td style={{ fontWeight: 500 }}>{v.name}</td>
                    <td className="left muted">{v.ramp}</td>
                    <td>{v.target === null ? "" : money(v.target)}</td>
                    <td className="strong">{money(v.closed)}</td>
                    <td className="left">
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <div className="bar" role="img" aria-label={`${pct(v.closed, v.target)} of target closed`}>
                          <span style={{ width: `${Math.round(share * 100)}%` }} />
                        </div>
                        <span style={{ width: 40, textAlign: "right" }}>{pct(v.closed, v.target)}</span>
                      </div>
                    </td>
                    <td className={low ? "warn" : "strong"}>
                      {money(v.expected)} {v.target ? `(${pct(v.expected, v.target)})` : ""}
                    </td>
                    <td>
                      {money(v.ceiling)} {v.target ? `(${pct(v.ceiling, v.target)})` : ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          ACV is Annual Contract Value, the HubSpot Amount (monthly fee) times 12. Expected and Ceiling follow the timing
          rules from your GTM Status sheet. Leadership-owned deals count in the company total only.
        </p>
      </section>
    </>
  );
}
