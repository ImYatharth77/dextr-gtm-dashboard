"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { InfoTip } from "@/components/info-tip";
import { SortHeader, type SortState } from "@/components/sort-header";
import { duration, money, percentOf as pct, rate as formatRate } from "@/lib/format";
import type { PeriodKey, RepRow, Totals } from "@/lib/home/build";
import type { HomeData } from "@/lib/home/load";
import { MAX_CUSTOM_DAYS as MAX_DAYS } from "@/lib/time/pacific";

const n = (x: number | null) => (x === null ? "–" : x.toLocaleString("en-US"));
const rate = (r: number | null) => (r === null ? "–" : formatRate(r));
const dur = (x: number | null) => (x === null ? "–" : duration(x));

type SortKey = "name" | "calls" | "connected" | "rate" | "talk" | "qualified" | "demosScheduled" | "demosHeld" | "closed";
type EmailSortKey = "name" | "sent" | "people" | "replied" | "accepted";
type LinkedinSortKey = "name" | "dms" | "people" | "connections";
const sortValue = (r: RepRow, k: SortKey): number | string | null => (k === "name" ? r.name : k === "rate" ? (r.calls ? (r.connected ?? 0) / r.calls : null) : r[k]);

/** "▲ 12", green when up, red when down; the comparison is named once under the tiles. */
function Delta({ now, before, format, label }: { now: number | null; before: number | null; format: (x: number) => string; label: string }) {
  if (now === null || before === null) return null;
  const diff = now - before;
  if (diff === 0) return <div className="delta" title={`Same as ${label}`}>No change</div>;
  return (
    <div className={diff > 0 ? "delta delta-up" : "delta delta-down"} title={`${format(before)} at ${label}`}>
      <span aria-hidden="true">{diff > 0 ? "▲" : "▼"} </span>
      <span className="sr-only">{diff > 0 ? "Up" : "Down"} </span>
      {format(Math.abs(diff))}
      <span className="sr-only"> vs {label}</span>
    </div>
  );
}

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
        startTransition(() => router.push(`/gtm?from=${from}&to=${to}`, { scroll: false }));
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

export function HomeView({ dataChecks, ...props }: HomeData & { dataChecks?: React.ReactNode }) {
  const [period, setPeriod] = useState<PeriodKey>(props.custom ? "custom" : "month");
  const [picking, setPicking] = useState(props.customInvalid);
  const router = useRouter();
  const [clearing, startClearing] = useTransition();
  const [sort, setSort] = useState<SortState<SortKey>>({ key: props.aircallConnected ? "calls" : "qualified", dir: "desc" });
  const d = props.periods[period] ?? props.periods.month!;
  const reps = [...d.reps].sort((a, b) => {
    const x = sortValue(a, sort.key);
    const y = sortValue(b, sort.key);
    const blank = (x === null ? 1 : 0) - (y === null ? 1 : 0); // blanks last either way
    if (blank) return blank;
    const c = typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number);
    return (sort.dir === "asc" ? c : -c) || a.name.localeCompare(b.name);
  });
  const t = d.totals;
  const prev = d.previous;
  const tiles: { label: string; value: string; key: keyof Totals; format: (x: number) => string }[] = [
    { label: "Calls attempted", value: n(t.calls), key: "calls", format: (x) => n(x) },
    { label: "Connected", value: n(t.connected), key: "connected", format: (x) => n(x) },
    { label: "Talk time", value: dur(t.talk), key: "talk", format: (x) => duration(x) },
    { label: "Qualified opps", value: n(t.qualified), key: "qualified", format: (x) => n(x) },
    { label: "Demos scheduled", value: n(t.demosScheduled), key: "demosScheduled", format: (x) => n(x) },
    { label: "Demos held", value: n(t.demosHeld), key: "demosHeld", format: (x) => n(x) },
    { label: "Deals closed", value: n(t.closed), key: "closed", format: (x) => n(x) },
    { label: "ACV closed", value: money(t.acvClosed), key: "acvClosed", format: (x) => money(x) },
  ];
  const [emailSort, setEmailSort] = useState<SortState<EmailSortKey>>({ key: "sent", dir: "desc" });
  const emails = [...d.emails].sort((a, b) => {
    const c = emailSort.key === "name" ? a.name.localeCompare(b.name) : a[emailSort.key] - b[emailSort.key];
    return (emailSort.dir === "asc" ? c : -c) || a.name.localeCompare(b.name);
  });
  const emailHead = (k: EmailSortKey, label: string, numeric = true) => (
    <SortHeader k={k} sort={emailSort} onSort={setEmailSort} numeric={numeric}>
      {label}
    </SortHeader>
  );
  const [liSort, setLiSort] = useState<SortState<LinkedinSortKey>>({ key: "dms", dir: "desc" });
  const li = props.linkedin.tables[period] ?? props.linkedin.tables.month ?? null;
  const liRows = li
    ? [...li.rows].sort((a, b) => {
        const c = liSort.key === "name" ? a.name.localeCompare(b.name) : a[liSort.key] - b[liSort.key];
        return (liSort.dir === "asc" ? c : -c) || a.name.localeCompare(b.name);
      })
    : [];
  const liHead = (k: LinkedinSortKey, label: string, numeric = true) => (
    <SortHeader k={k} sort={liSort} onSort={setLiSort} numeric={numeric}>
      {label}
    </SortHeader>
  );
  const sortHead = (k: SortKey, label: string, numeric = true) => (
    <SortHeader k={k} sort={sort} onSort={setSort} numeric={numeric}>
      {label}
    </SortHeader>
  );

  return (
    <>
      <section className="section" style={{ gap: 16 }}>
        <div className="card-head">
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
                  onClick={() => startClearing(() => router.push("/gtm", { scroll: false }))}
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
          {tiles.map((tile) => (
            <div key={tile.label} className="stat">
              <div className="stat-label">{tile.label}</div>
              <div className="stat-value" style={{ fontSize: "clamp(20px, 1.9vw, 26px)", whiteSpace: "nowrap" }}>{tile.value}</div>
              {prev && <Delta now={t[tile.key] as number | null} before={prev.totals[tile.key] as number | null} format={tile.format} label={prev.label} />}
            </div>
          ))}
        </div>
        <div className="card-head">
          <span className="muted small">
            {props.aircallConnected ? "Calls are reps only; deals count everyone's." : "Call numbers appear once Aircall is connected."}
            {prev && ` Arrows compare with ${prev.label}.`}
          </span>
          <InfoTip>
            <span>Today, this week (Sunday to Saturday), this month and custom ranges run midnight to midnight Pacific time, whatever time zone the rep works in.</span>
            <span>Deal numbers form a funnel: each deal counts at the furthest stage it reached in the period and at every stage before it, so qualified opps are never fewer than demos scheduled. Moving a deal back and forward again doesn&apos;t count, nor does a stage the deal left within 5 minutes.</span>
            <span>Every answered call counts as connected for now, voicemails included. Talk time runs from answer to hang-up on outbound calls, so ringing isn&apos;t counted but voicemails left are.</span>
            <span>The change under each number compares with the same stretch of the previous period: today with the same weekday last week, this week and month with the same point last week and month.</span>
          </InfoTip>
        </div>
      </section>

      {props.dataCheck.length > 0 && (
        <section className="notice" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 16px" }}>
          <div style={{ fontWeight: 600, color: "var(--warn-title)" }}>Data check</div>
          <div>{props.dataCheck.join(" ")}</div>
          <a href="#data-checks" style={{ marginLeft: "auto", fontWeight: 500 }}>
            See details
          </a>
        </section>
      )}

      <section className="section">
        <div className="card-head">
          <h2>Calling leaderboard, {d.label}</h2>
          <InfoTip>
            <span>Sales reps only{props.offLeaderboard.length ? `; ${props.offLeaderboard.join(", ")} (enterprise) and leadership aren\u2019t ranked` : "; leadership isn\u2019t ranked"}. Click a column to sort by it, and a rep&apos;s name to see their deals.</span>
          </InfoTip>
        </div>
        <div className="table-scroll">
          <table className="num-table phone-cards sortable-head">
            <thead>
              <tr>
                {sortHead("name", "Rep", false)}
                {sortHead("calls", "Attempted")}
                {sortHead("connected", "Connected")}
                {sortHead("rate", "Connect rate")}
                {sortHead("talk", "Talk time")}
                {sortHead("qualified", "Qualified opps")}
                {sortHead("demosScheduled", "Demos scheduled")}
                {sortHead("demosHeld", "Demos held")}
                {sortHead("closed", "Closed")}
              </tr>
            </thead>
            <tbody>
              {reps.map((r, i) => (
                <tr key={r.ownerId}>
                  <td>
                    <span className="muted" style={{ display: "inline-block", width: 22 }}>
                      {i + 1}
                    </span>
                    <Link href={`/deals?view=all&owner=${encodeURIComponent(r.name)}`} className="rep-link" title={`See ${r.name}'s deals`}>
                      {r.name}
                    </Link>
                  </td>
                  <td data-label="Attempted">{n(r.calls)}</td>
                  <td data-label="Connected">{n(r.connected)}</td>
                  <td data-label="Connect rate">{r.calls ? rate((r.connected ?? 0) / r.calls) : "–"}</td>
                  <td data-label="Talk time">{dur(r.talk)}</td>
                  <td data-label="Qualified opps">{r.qualified}</td>
                  <td data-label="Demos scheduled">{r.demosScheduled}</td>
                  <td data-label="Demos held">{r.demosHeld}</td>
                  <td data-label="Closed" className="strong">{r.closed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="section">
        <div className="card-head">
          <h2>Email activity, {d.label}</h2>
          <InfoTip>
            <span>Emails logged in HubSpot that each person sent to at least one address outside dextr.ai. Emails only to Dextr addresses don&apos;t count, nor do emails received.</span>
            <span>People emailed counts different outside addresses. People who replied counts how many of the people they emailed (in the period or the 30 days before) wrote back; out-of-office and other automatic answers, and calendar responses, don&apos;t count.</span>
            <span>Meetings accepted counts meeting invitations accepted by people outside Dextr. Sales reps and enterprise sellers are shown; click a name to see their deals.</span>
          </InfoTip>
        </div>
        <div className="table-scroll">
          <table className="num-table phone-cards sortable-head">
            <thead>
              <tr>
                {emailHead("name", "Person", false)}
                {emailHead("sent", "Emails sent")}
                {emailHead("people", "People emailed")}
                {emailHead("replied", "People who replied")}
                {emailHead("accepted", "Meetings accepted")}
              </tr>
            </thead>
            <tbody>
              {emails.map((r) => (
                <tr key={r.ownerId}>
                  <td>
                    <Link href={`/deals?view=all&owner=${encodeURIComponent(r.name)}`} className="rep-link" title={`See ${r.name}'s deals`}>
                      {r.name}
                    </Link>
                    {r.role === "enterprise" && <span className="muted small"> (enterprise)</span>}
                  </td>
                  <td data-label="Emails sent" className="strong">{n(r.sent)}</td>
                  <td data-label="People emailed">{n(r.people)}</td>
                  <td data-label="People who replied">{n(r.replied)}</td>
                  <td data-label="Meetings accepted">{n(r.accepted)}</td>
                </tr>
              ))}
              {emails.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted" style={{ textAlign: "left" }}>
                    No sales reps or enterprise sellers are set up yet (Settings → Team).
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="section">
        <div className="card-head">
          <h2>LinkedIn activity, {d.label}</h2>
          <InfoTip>
            <span>LinkedIn messages each rep sent from their own LinkedIn, through Unipile. Reps on La Growth Machine aren&apos;t here. Only messages the rep sent count, each once; received messages don&apos;t, and no message text is kept.</span>
            <span>People messaged counts different people. In the totals row, someone two reps messaged counts once. A chat whose recipient isn&apos;t known yet counts as one person.</span>
            <span>New connections are people who became a connection, accepted invitations included. LinkedIn can take up to 6 hours to report one. A rep appears once their LinkedIn is connected and mapped in Settings → LinkedIn. Days are Pacific.</span>
          </InfoTip>
        </div>
        {props.linkedin.state === "not_configured" ? (
          <p className="muted">LinkedIn isn&apos;t connected yet. It appears here once Unipile is set up (UNIPILE_API_KEY and UNIPILE_WEBHOOK_SECRET; see SETUP.md).</p>
        ) : props.linkedin.state === "not_set_up" ? (
          <p className="muted">LinkedIn is configured, but its tables don&apos;t exist yet: run supabase/migrations/20261210000000_linkedin.sql in Supabase.</p>
        ) : (
          <div className="table-scroll">
            <table className="num-table phone-cards sortable-head">
              <thead>
                <tr>
                  {liHead("name", "Rep", false)}
                  {liHead("dms", "Messages sent")}
                  {liHead("people", "People messaged")}
                  {liHead("connections", "New connections")}
                </tr>
              </thead>
              <tbody>
                {liRows.map((r) => (
                  <tr key={r.ownerId}>
                    <td>{r.name}</td>
                    <td data-label="Messages sent" className="strong">{n(r.dms)}</td>
                    <td data-label="People messaged">{n(r.people)}</td>
                    <td data-label="New connections">{n(r.connections)}</td>
                  </tr>
                ))}
                {liRows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="muted" style={{ textAlign: "left" }}>
                      No rep&apos;s LinkedIn is connected yet. An admin can map accounts or make a connect link in Settings → LinkedIn.
                    </td>
                  </tr>
                ) : (
                  li && (
                    <tr className="total-row">
                      <td>
                        <strong>Total</strong>
                      </td>
                      <td data-label="Messages sent" className="strong">{n(li.totals.dms)}</td>
                      <td data-label="People messaged">{n(li.totals.people)}</td>
                      <td data-label="New connections">{n(li.totals.connections)}</td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {dataChecks}

      <section className="section">
        <div className="card-head">
          <h2>Team funnel vs baseline, {d.label}</h2>
          <InfoTip>
            <span>Reps only. Each deal counts at the furthest step it reached in the period and at every step before it, so a deal booked for a demo today counts as a qualified opp today too.</span>
            <span>Each row is a conversion rate: of the total at one step, how many moved to the next in the period. Drop-offs are the ones that didn&apos;t. On the calls rows, the totals are calls. Baselines are set in Settings.</span>
          </InfoTip>
        </div>
        <div className="table-scroll">
          <table className="num-table phone-cards">
            <thead>
              <tr>
                <th>Step</th>
                <th>Total prospects</th>
                <th>Moved to next stage</th>
                <th>Drop-offs</th>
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
                    <td data-label="Total prospects">{n(f.from)}</td>
                    <td data-label="Moved to next stage">{n(f.to)}</td>
                    <td data-label="Drop-offs" className={f.from !== null && f.to !== null && f.from - f.to > 0 ? "warn" : undefined}>{f.from === null || f.to === null ? "–" : n(Math.max(0, f.from - f.to))}</td>
                    <td data-label="Actual" className="strong">{rate(f.actual)}</td>
                    <td data-label="Baseline" className="muted">{rate(f.baseline)}</td>
                    <td data-label="Status" className="left" style={below ? { color: "var(--bad)", fontWeight: 600 } : { color: "var(--good)" }}>
                      {f.actual === null ? <span className="muted">Not enough data yet</span> : below ? "Below baseline" : "On or above"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="section">
        <div className="card-head">
          <h2>Revenue vs plan target, {props.monthName}</h2>
          <InfoTip>
            <span>ACV is Annual Contract Value, the HubSpot Amount (monthly fee) times 12. Expected and Ceiling count deals from Demo Scheduled onwards, following the timing rules set in Settings.</span>
            <span>Targets come from the financial model (Settings → Targets). The company target is every plan line, seats with no seller yet included.</span>
            <span>Leadership-owned deals count in the company total only.</span>
          </InfoTip>
        </div>
        <div className="muted">
            Company: <strong style={{ color: "var(--ink)" }}>{money(props.company.closed)}</strong> closed,{" "}
            <strong style={{ color: "var(--ink)" }}>{money(props.company.expected)}</strong> expected, of {money(props.company.target)} target
            {props.company.target > props.company.closed ? (
              <>
                ; <strong className="warn">{money(props.company.target - props.company.closed)} short</strong>
              </>
            ) : null}
            .{" "}
            <Link href="/pipeline">What closes the gap</Link>
        </div>
        <div className="table-scroll">
          <table className="num-table phone-cards">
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
                    <td>
                      <Link href={`/deals?view=all&owner=${encodeURIComponent(v.name)}`} className="rep-link">
                        {v.name}
                      </Link>
                    </td>
                    <td data-label="Ramp month" className="left muted">{v.ramp}</td>
                    <td data-label={`${props.monthName} target`}>{v.target === null ? "" : money(v.target)}</td>
                    <td data-label="Closed" className="strong">{money(v.closed)}</td>
                    <td data-label="Closed vs target" className="left">
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <div className="bar" role="img" aria-label={`${pct(v.closed, v.target)} of target closed`}>
                          <span style={{ width: `${Math.round(share * 100)}%` }} />
                        </div>
                        <span style={{ width: 40, textAlign: "right" }}>{pct(v.closed, v.target)}</span>
                      </div>
                    </td>
                    <td data-label="Expected" className={low ? "warn" : "strong"}>
                      {money(v.expected)} {v.target ? `(${pct(v.expected, v.target)})` : ""}
                    </td>
                    <td data-label="Ceiling">
                      {money(v.ceiling)} {v.target ? `(${pct(v.ceiling, v.target)})` : ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
