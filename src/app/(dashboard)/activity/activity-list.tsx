"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { Pagination, usePages } from "@/components/pagination";
import type { ActivityDeal } from "@/lib/activity/load";
import { FLAG_LABELS } from "@/lib/activity/rigor";
import { CALL_OUTCOMES, callLength } from "@/lib/hubspot/dispositions";
import { formatPacificDateTime } from "@/lib/time/pacific";
import { setPushed } from "./actions";
import { LinkedText } from "@/components/linked-text";

type Activity = {
  key: string;
  type: string;
  at: string | null;
  who: string | null;
  title: string | null;
  body: string | null;
  direction: string | null;
  status: string | null;
  durationMs: number | null;
  details: Record<string, string | undefined>;
};

const TYPE_LABEL: Record<string, string> = { call: "Call", email: "Email", meeting: "Meeting", note: "Note", task: "Task" };
const STAGES = ["Qualified Opp", "Demo Scheduled", "Demo Held", "Negotiations", "Contract Sent", "Closed Won", "Closed Lost"];

function money(n: number) {
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

/** "Call, outbound, Connected, 6:12" etc. */
function summarize(a: { type: string; direction?: string | null; status?: string | null; durationMs?: number | null; title?: string | null; disposition?: string }) {
  const parts: string[] = [TYPE_LABEL[a.type] ?? a.type];
  if (a.type === "call") {
    if (a.direction) parts.push(a.direction.toLowerCase());
    const outcome = a.disposition ? CALL_OUTCOMES[a.disposition] : undefined;
    if (outcome) parts.push(outcome.toLowerCase());
    const len = callLength(a.durationMs);
    if (len) parts.push(len);
  } else if (a.title) {
    parts.push(`"${a.title}"`);
  }
  return parts.join(", ");
}

function Detail({ a }: { a: Activity }) {
  const meta: [string, string][] = [];
  if (a.who) meta.push(["By", a.who]);
  if (a.at) meta.push(["When", `${formatPacificDateTime(a.at)} PT`]);
  if (a.type === "call") {
    if (a.direction) meta.push(["Direction", a.direction.toLowerCase()]);
    const outcome = a.details.disposition ? CALL_OUTCOMES[a.details.disposition] : undefined;
    if (outcome) meta.push(["Outcome", outcome]);
    const len = callLength(a.durationMs);
    if (len) meta.push(["Length", len]);
    const number = a.details.to_number ?? a.details.from_number;
    if (number) meta.push(["Number", String(number)]);
    if (a.details.source === "aircall") meta.push(["Source", "Aircall only, not logged in HubSpot"]);
    if (a.details.recording_url) meta.push(["Recording", "Available in Aircall"]);
  }
  if (a.type === "email") {
    if (a.details.from) meta.push(["From", String(a.details.from)]);
    if (a.details.to) meta.push(["To", String(a.details.to)]);
  }
  if (a.type === "meeting" && a.status) meta.push(["Outcome", a.status.toLowerCase().replace(/_/g, " ")]);
  if (a.type === "task" && a.status) meta.push(["Status", a.status.toLowerCase().replace(/_/g, " ")]);
  return (
    <div style={{ flex: "2 1 420px", minWidth: 0, background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 14, boxShadow: "var(--shadow-card)", padding: "18px 20px", display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ fontSize: 17, fontWeight: 600 }}>{a.title || summarize({ ...a, disposition: a.details.disposition })}</div>
      <div style={{ display: "grid", gridTemplateColumns: "110px minmax(0, 1fr)", gap: "4px 12px" }}>
        {meta.map(([k, v]) => (
          <div key={k} style={{ display: "contents" }}>
            <div className="muted">{k}</div>
            <div style={{ overflowWrap: "anywhere" }}>{v}</div>
          </div>
        ))}
      </div>
      {a.body && <div style={{ borderTop: "1px solid var(--line-soft)", paddingTop: 12, whiteSpace: "pre-line", overflowWrap: "anywhere" }}><LinkedText text={a.body} /></div>}
    </div>
  );
}

function Expanded({ deal, canEdit }: { deal: ActivityDeal; canEdit: boolean }) {
  const [activities, setActivities] = useState<Activity[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  const [saving, startSaving] = useTransition();
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/deals/${deal.id}/activities`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? `Error ${r.status}`);
        if (!cancelled) setActivities(j.activities);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [deal.id]);

  const note = deal.pushed
    ? `Marked by ${deal.pushed.by ?? "someone"}, ${formatPacificDateTime(deal.pushed.at)} PT. Not counted in this month's forecast.`
    : "Timing status comes from the stage and days in stage. The deal owner can mark it pushed if the prospect asks to wait.";

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 16, padding: "16px 12px 20px 40px", background: "var(--surface-tint)", borderBottom: "1px solid var(--line)", animation: "rise 220ms var(--ease) both" }}>
      <div style={{ flex: "1 1 340px", minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
        {deal.open && (
          <div className="field" style={{ paddingBottom: 14, marginBottom: 6, borderBottom: "1px solid var(--line)" }}>
            <label htmlFor={`ov-${deal.id}`} style={{ fontWeight: 600, color: "var(--ink)", fontSize: 15 }}>
              This month&apos;s forecast
            </label>
            <select
              id={`ov-${deal.id}`}
              className="input"
              style={{ maxWidth: 320 }}
              value={deal.pushed ? "pushed" : "rules"}
              disabled={!canEdit || saving}
              onChange={(e) => {
                const pushed = e.target.value === "pushed";
                setSaveError(null);
                startSaving(async () => {
                  const r = await setPushed(deal.id, pushed);
                  if (r.error) setSaveError(r.error);
                });
              }}
            >
              <option value="rules">Follow the timing rules</option>
              <option value="pushed">Pushed / inactive</option>
            </select>
            <span className="muted small">{saving ? "Saving…" : note}</span>
            {!canEdit && <span className="muted small">Only {deal.owner} or an admin can change this.</span>}
            {saveError && (
              <span role="alert" className="error-text small">
                {saveError}
              </span>
            )}
          </div>
        )}
        <div style={{ fontWeight: 600 }}>Recent activity</div>
        {error && <p className="error-text">Couldn&apos;t load activity: {error}</p>}
        {!activities && !error && <p className="muted">Loading…</p>}
        {activities?.length === 0 && <p className="muted">Nothing logged in HubSpot for this deal, its contacts or its company.</p>}
        {activities?.slice(0, 10).map((a, i) => (
          <button
            key={a.key}
            type="button"
            aria-pressed={i === selected}
            onClick={() => setSelected(i)}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 2,
              width: "100%",
              minHeight: 44,
              padding: "10px 12px",
              textAlign: "left",
              font: "inherit",
              color: "var(--ink)",
              cursor: "pointer",
              borderRadius: "var(--radius)",
              border: `1px solid ${i === selected ? "var(--accent)" : "var(--line)"}`,
              background: "var(--surface)",
              boxShadow: i === selected ? "0 0 0 1px var(--accent)" : "none",
              transition: "border-color 150ms, box-shadow 150ms",
            }}
          >
            <span className="muted small">{a.at ? formatPacificDateTime(a.at) : "No date"}</span>
            <span>
              <strong>{TYPE_LABEL[a.type] ?? a.type}</strong>
              <span style={{ color: "var(--ink-2)" }}>
                {a.who ? `, ${a.who}` : ""}
                {a.type === "call" ? `, ${summarize({ ...a, disposition: a.details.disposition }).split(", ").slice(1).join(", ")}` : a.title ? `: ${a.title}` : ""}
              </span>
            </span>
          </button>
        ))}
        <Link href={`/accounts?deal=${deal.id}`} style={{ marginTop: 6, padding: "10px 0" }}>
          Open full account page
        </Link>
      </div>
      {activities && activities[selected] && <Detail a={activities[selected]} />}
    </div>
  );
}

const DAY_STYLE = [
  { background: "transparent", color: "var(--ink)" },
  { background: "#fbe7c6", color: "#4a2a0e" },
  { background: "#f6cdb0", color: "#4a1e05" },
  { background: "#e9a7a0", color: "#4a0f0a" },
] as const;

const GRID = "28px minmax(220px, 2.2fr) minmax(140px, 1.1fr) minmax(110px, 1fr) minmax(240px, 2.4fr) 90px minmax(150px, 1.3fr)";

export function ActivityList(props: {
  deals: ActivityDeal[];
  owners: { id: number; name: string }[];
  touchLevels: [number, number, number];
  myOwnerId: number | null;
  isAdmin: boolean;
}) {
  const { deals, touchLevels } = props;
  const [query, setQuery] = useState("");
  const [owner, setOwner] = useState("all");
  const [stage, setStage] = useState("open");
  const [sort, setSort] = useState("recent");
  const [minDays, setMinDays] = useState(0);
  const [flag, setFlag] = useState("any");
  const [open, setOpen] = useState<number | null>(null);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = deals.filter(
      (d) =>
        (!q || d.name.toLowerCase().includes(q)) &&
        (owner === "all" || String(d.ownerId) === owner) &&
        (stage === "all" || (stage === "open" ? d.open : d.stageLabel === stage)) &&
        (minDays === 0 || d.daysSinceTouch === null || d.daysSinceTouch > minDays) &&
        (flag === "any" || (flag === "flagged" ? d.flags.length > 0 : d.flags.includes(flag as never))),
    );
    const never = Number.MAX_SAFE_INTEGER;
    const sorters: Record<string, (a: ActivityDeal, b: ActivityDeal) => number> = {
      recent: (a, b) => (a.daysSinceTouch ?? never) - (b.daysSinceTouch ?? never),
      stale: (a, b) => (b.daysSinceTouch ?? never) - (a.daysSinceTouch ?? never),
      value: (a, b) => (b.acv ?? -1) - (a.acv ?? -1),
      name: (a, b) => a.name.localeCompare(b.name),
    };
    return list.sort((a, b) => sorters[sort](a, b) || a.name.localeCompare(b.name));
  }, [deals, query, owner, stage, sort, minDays, flag]);
  const paged = usePages(shown, JSON.stringify([query, owner, stage, sort, minDays, flag]));

  const [w, x, y] = touchLevels;
  return (
    <section className="section" style={{ gap: 16 }}>
      <h1>Activity</h1>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-end" }}>
        <div className="field" style={{ flex: "1 1 240px", maxWidth: 360 }}>
          <label htmlFor="deal-search">Search</label>
          <input id="deal-search" type="search" className="input" placeholder="Deal or company name" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="owner-filter">Owner</label>
          <select id="owner-filter" className="input" value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="all">All owners</option>
            {props.owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="stage-filter">Stage</label>
          <select id="stage-filter" className="input" value={stage} onChange={(e) => setStage(e.target.value)}>
            <option value="open">All open deals</option>
            {STAGES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
            <option value="all">All deals, including closed</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="flag-filter">Flags</label>
          <select id="flag-filter" className="input" value={flag} onChange={(e) => setFlag(e.target.value)}>
            <option value="any">Any</option>
            <option value="flagged">Any flag</option>
            {Object.entries(FLAG_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="sort-by">Sort by</label>
          <select id="sort-by" className="input" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="recent">Most recent activity</option>
            <option value="stale">Longest since last touch</option>
            <option value="value">Deal value, high to low</option>
            <option value="name">Company name, A to Z</option>
          </select>
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px 16px" }}>
        <div role="group" aria-label="Days since last touch" className="chip-row">
          {[0, w, x, y].map((n) => (
            <button key={n} type="button" className="chip" aria-pressed={minDays === n} onClick={() => setMinDays(n)}>
              {n === 0 ? "All" : `More than ${n} days`}
            </button>
          ))}
        </div>
        <div className="muted small" style={{ display: "flex", flexWrap: "wrap", gap: "8px 16px", marginLeft: "auto" }}>
          <span>
            <span aria-hidden="true" style={{ display: "inline-block", width: 10, height: 10, background: DAY_STYLE[1].background, border: "1px solid #c98a2e", marginRight: 6 }} />
            {w + 1} to {x} days
          </span>
          <span>
            <span aria-hidden="true" style={{ display: "inline-block", width: 10, height: 10, background: DAY_STYLE[2].background, border: "1px solid #b4561c", marginRight: 6 }} />
            {x + 1} to {y} days
          </span>
          <span>
            <span aria-hidden="true" style={{ display: "inline-block", width: 10, height: 10, background: DAY_STYLE[3].background, border: "1px solid #8e2a22", marginRight: 6 }} />
            Over {y} days, or never
          </span>
        </div>
      </div>

      <div className="muted" aria-live="polite">
        {shown.length} of {deals.length} deals shown. Click a deal to see its recent activity. A touch is a call, email or
        meeting logged on the deal, its contacts or its company. Days are counted on Pacific time.
      </div>

      <div className="table-scroll">
        <div style={{ minWidth: 1080 }}>
          <div style={{ display: "grid", gridTemplateColumns: GRID, gap: 12, padding: "10px 12px", color: "var(--muted)", fontWeight: 500, borderBottom: "1px solid var(--line)" }}>
            <div />
            <div>Deal</div>
            <div>Stage</div>
            <div>Owner</div>
            <div>Last activity</div>
            <div style={{ textAlign: "right" }}>Days since</div>
            <div>Next step</div>
          </div>
          {paged.rows.map((d) => {
            const isOpen = open === d.id;
            const canEdit = props.isAdmin || (props.myOwnerId !== null && d.ownerId === props.myOwnerId);
            const last = d.lastTouch;
            return (
              <div key={d.id}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpen(isOpen ? null : d.id)}
                  className="row-button"
                  style={{
                    display: "grid",
                    gridTemplateColumns: GRID,
                    gap: 12,
                    width: "100%",
                    minHeight: 44,
                    padding: 12,
                    border: "none",
                    borderBottom: "1px solid var(--line-soft)",
                    font: "inherit",
                    color: "var(--ink)",
                    textAlign: "left",
                    cursor: "pointer",
                    alignItems: "start",
                    background: isOpen ? "var(--surface-tint)" : undefined,
                  }}
                >
                  <span aria-hidden="true" style={{ display: "inline-flex", paddingTop: 3, transition: "transform 180ms var(--ease)", transform: `rotate(${isOpen ? 90 : 0}deg)` }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M9 6l6 6-6 6" />
                    </svg>
                  </span>
                  <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ fontWeight: 600, color: "var(--ink)" }}>{d.name}</span>
                    {d.flags.length > 0 && <span className="warn small">{d.flags.map((f) => FLAG_LABELS[f]).join(", ")}</span>}
                  </span>
                  <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <span>{d.stageLabel}</span>
                    <span className="muted small">{d.acv === null ? "No amount set" : `${money(d.acv)} ACV`}</span>
                    {d.timingLabel && (
                      <span className="small" style={{ color: d.timing === "pushed_inactive" ? "var(--ink-2)" : d.timing === "on_pace" ? "var(--good)" : d.timing === "stalled" || d.timing === "past_pace" ? "var(--bad)" : "var(--muted)", fontWeight: d.timing === "pushed_inactive" ? 600 : 500 }}>
                        {d.timingLabel}
                      </span>
                    )}
                  </span>
                  <span>{d.owner}</span>
                  <span style={{ color: "var(--ink-2)" }}>
                    {last ? `${summarize({ ...last, disposition: last.disposition ?? undefined })}${last.ownerName ? `, ${last.ownerName}` : ""}, ${formatPacificDateTime(last.at)}` : "No calls, emails or meetings logged"}
                  </span>
                  <span style={{ textAlign: "right" }}>
                    <span style={{ display: "inline-block", minWidth: 36, padding: "2px 10px", borderRadius: 999, textAlign: "center", fontWeight: d.touchLevel ? 600 : 400, ...DAY_STYLE[d.open ? d.touchLevel : 0] }}>
                      {d.daysSinceTouch ?? "Never"}
                    </span>
                  </span>
                  <span className={d.nextStepLabel || !d.open ? undefined : "warn"} style={{ fontWeight: d.nextStepLabel ? 400 : 500 }}>
                    {d.nextStepLabel ?? (d.open ? "None scheduled" : "Closed")}
                  </span>
                </button>
                {isOpen && <Expanded deal={d} canEdit={canEdit} />}
              </div>
            );
          })}
          {shown.length === 0 && <p className="muted" style={{ padding: 12 }}>No deals match these filters.</p>}
        </div>
      </div>
      <Pagination paged={paged} label="Deals" />
    </section>
  );
}
