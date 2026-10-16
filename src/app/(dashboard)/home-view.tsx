"use client";

import Link from "next/link";
import { useState } from "react";

export type PeriodKey = "today" | "week" | "month";

export type RepRow = {
  ownerId: number;
  name: string;
  calls: number | null; // null until Aircall is connected
  connected: number | null;
  qualified: number;
  demosScheduled: number;
  demosHeld: number;
  closed: number;
};

export type PeriodData = {
  label: string; // "today", "this week", "October to date"
  totals: { calls: number | null; connected: number | null; qualified: number; demosScheduled: number; demosHeld: number; closed: number; acvClosed: number };
  reps: RepRow[];
  funnel: { step: string; actual: number | null; baseline: number }[];
};

export type RevenueRow = { name: string; ramp: string; target: number | null; closed: number; expected: number; ceiling: number };

const n = (x: number | null) => (x === null ? "–" : x.toLocaleString("en-US"));
const money = (x: number) => `$${Math.round(x).toLocaleString("en-US")}`;
const pct = (a: number, b: number | null) => (b ? `${Math.round((a / b) * 100)}%` : "");
const rate = (r: number | null) => (r === null ? "–" : `${Math.round(r * 1000) / 10}%`);

const SORTS: { key: keyof RepRow; label: string }[] = [
  { key: "calls", label: "Attempted" },
  { key: "connected", label: "Connected" },
  { key: "qualified", label: "Qualified" },
  { key: "closed", label: "Closed" },
];

export function HomeView(props: {
  periods: Record<PeriodKey, PeriodData>;
  monthName: string;
  aircallConnected: boolean;
  dataCheck: string[];
  revenue: RevenueRow[];
  company: { target: number; closed: number; expected: number };
}) {
  const [period, setPeriod] = useState<PeriodKey>("month");
  const [sort, setSort] = useState<keyof RepRow>(props.aircallConnected ? "calls" : "qualified");
  const d = props.periods[period];
  const reps = [...d.reps].sort((a, b) => ((b[sort] as number | null) ?? -1) - ((a[sort] as number | null) ?? -1) || a.name.localeCompare(b.name));
  const t = d.totals;
  const tiles: [string, string][] = [
    ["Calls attempted", n(t.calls)],
    ["Connected", n(t.connected)],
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
              <button key={k} type="button" className="chip" aria-pressed={period === k} onClick={() => setPeriod(k)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", borderTop: "1px solid var(--line)", borderBottom: "1px solid var(--line)" }}>
          {tiles.map(([label, value]) => (
            <div key={label} className="stat">
              <div className="stat-label">{label}</div>
              <div style={{ fontSize: 24, fontWeight: 600 }}>{value}</div>
            </div>
          ))}
        </div>
        <p className="muted small">
          Today, this week (Sunday to Saturday) and this month run midnight to midnight Pacific time, whatever time zone the
          rep works in. Call numbers count reps only{props.aircallConnected ? "" : " and appear once Aircall is connected"}. Deal numbers count deals that entered the stage in the period,
          including stages a deal skipped, and include enterprise and leadership-owned deals. Every answered call counts as
          connected for now, voicemails included.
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
        <p className="muted small">Reps only. Baselines are set in Settings.</p>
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
                        <div style={{ flex: 1, height: 8, background: "#e6e8ec", borderRadius: 4, minWidth: 100 }} role="img" aria-label={`${pct(v.closed, v.target)} of target closed`}>
                          <div style={{ height: 8, borderRadius: 4, background: "var(--accent)", width: `${Math.round(share * 100)}%` }} />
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
