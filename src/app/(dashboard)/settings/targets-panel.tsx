"use client";

import { useState, useTransition } from "react";
import { money, rate, shortDate } from "@/lib/format";
import { companyTarget, lineTarget, planMonths, type PlanLine, type SalesPlan, type TeamPerson } from "@/lib/targets/plan";
import { checkPlan, importPlan, setLineSellers, type CheckResult, type TargetsResult } from "./targets-actions";

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Sep 26" from "2026-09", as the model heads its columns. */
const monthHead = (m: string) => `${MONTH_ABBR[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
const cell = (n: number | null) => (n === null ? "" : n === 0 ? "-" : money(n));

function Result({ r }: { r: TargetsResult }) {
  if (r.error) return <p role="alert" className="notice">{r.error}</p>;
  if (r.message) return <p className="notice notice-good">{r.message}</p>;
  return null;
}

/** Who sells a line, with a picker for admins. */
function Sellers({ line, team, canEdit }: { line: PlanLine; team: TeamPerson[]; canEdit: boolean }) {
  // Someone no longer in a selling role can't be picked again, so they start unticked.
  const [picked, setPicked] = useState<number[]>(line.ownerIds.filter((id) => team.some((p) => p.ownerId === id)));
  const [pending, start] = useTransition();
  const [result, setResult] = useState<TargetsResult>({});
  const nameOf = (id: number) => team.find((p) => p.ownerId === id)?.fullName ?? `Owner ${id}`;
  const label = line.ownerIds.length ? line.ownerIds.map(nameOf).join(", ") : <span className="muted">No seller yet</span>;
  if (!canEdit) return <>{label}</>;
  return (
    <details>
      <summary style={{ cursor: "pointer" }}>
        {label}
        {line.manual && <span className="muted small"> (set by hand)</span>}
      </summary>
      <fieldset style={{ border: 0, padding: "6px 0", margin: 0, display: "grid", gap: 4 }}>
        <legend className="muted small">Whose deals count for {line.name}</legend>
        {team.map((p) => (
          <label key={p.ownerId} style={{ display: "flex", gap: 6, alignItems: "center", minHeight: 32 }}>
            <input
              type="checkbox"
              checked={picked.includes(p.ownerId)}
              onChange={(e) => setPicked((s) => (e.target.checked ? [...s, p.ownerId] : s.filter((id) => id !== p.ownerId)))}
            />
            {p.fullName}
          </label>
        ))}
        <button type="button" className="btn" disabled={pending} onClick={() => start(async () => setResult(await setLineSellers(line.key, picked)))}>
          {pending ? "Saving…" : picked.length ? "Save" : "Save as no seller yet"}
        </button>
        <Result r={result} />
      </fieldset>
    </details>
  );
}

/** The plan as a grid: one row per line, one column per month, the company total underneath. */
function PlanGrid({ plan, team, canEdit, month, editable }: { plan: SalesPlan; team: TeamPerson[]; canEdit: boolean; month: string; editable: boolean }) {
  const months = planMonths(plan);
  const now = { background: "var(--accent-soft, rgba(37, 99, 235, 0.08))" };
  return (
    <div className="table-scroll">
      <table className="num-table wrap-first">
        <thead>
          <tr>
            <th>Line</th>
            <th className="left">Sellers</th>
            <th className="left">Segment</th>
            <th>Starts</th>
            <th>ARR a customer</th>
            <th>Demo to close</th>
            {months.map((m) => (
              <th key={m} style={m === month ? now : undefined} aria-current={m === month ? "date" : undefined}>
                {monthHead(m)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {plan.lines.map((l) => (
            <tr key={l.key}>
              <td style={{ fontWeight: 500 }}>{l.name}</td>
              <td className="left" style={{ minWidth: 160 }}>
                {editable ? <Sellers key={l.ownerIds.join(",")} line={l} team={team} canEdit={canEdit} /> : l.ownerIds.length ? l.ownerIds.map((id) => team.find((p) => p.ownerId === id)?.fullName ?? id).join(", ") : <span className="muted">No seller yet</span>}
              </td>
              <td className="left">{l.segment ?? ""}</td>
              <td>{l.startDate ? `${shortDate(l.startDate)}, ${l.startDate.slice(0, 4)}` : ""}</td>
              <td>{l.avgArr ? money(l.avgArr) : ""}</td>
              <td>{l.demoToClose ? rate(l.demoToClose) : ""}</td>
              {months.map((m) => (
                <td key={m} style={m === month ? now : undefined}>
                  {cell(lineTarget(l, m))}
                </td>
              ))}
            </tr>
          ))}
          <tr className="total-row">
            <td>Company</td>
            <td colSpan={5} />
            {months.map((m) => (
              <td key={m} style={m === month ? now : undefined}>
                {money(companyTarget(plan, m))}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** Paste the model's seller table, check what it reads, then import. */
function ImportForm({ team, month }: { team: TeamPerson[]; month: string }) {
  const [text, setText] = useState("");
  const [checked, setChecked] = useState<CheckResult | null>(null);
  const [result, setResult] = useState<TargetsResult>({});
  const [pending, start] = useTransition();
  const preview: SalesPlan | null = checked && "lines" in checked ? { lines: checked.lines, importedAt: null, importedBy: null } : null;
  return (
    <div className="section card" style={{ gap: 12 }}>
      <h2>Update from the model</h2>
      <p className="muted">
        In the financial model&apos;s Revenue sheet, select from the &ldquo;Seller / Channel&rdquo; heading down to the last
        seller, across to the last month, copy, and paste here. Check shows what will be imported; nothing changes until you
        import. Importing replaces every target; sellers you set by hand stay.
      </p>
      <textarea
        className="input"
        aria-label="Seller table pasted from the model"
        rows={6}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setChecked(null);
          setResult({});
        }}
        placeholder="Seller / Channel	Segment	Start Date	…	Sep-26	Oct-26	…"
        style={{ fontFamily: "var(--font-mono, monospace)", fontSize: 12, width: "100%" }}
      />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn" disabled={pending || !text.trim()} onClick={() => start(async () => setChecked(await checkPlan(text)))}>
          {pending && !preview ? "Checking…" : "Check"}
        </button>
        {preview && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await importPlan(text);
                setResult(r);
                if (!r.error) {
                  setText("");
                  setChecked(null);
                }
              })
            }
          >
            {pending ? "Importing…" : `Import ${preview.lines.length} lines`}
          </button>
        )}
      </div>
      {checked && "error" in checked && <p role="alert" className="notice">{checked.error}</p>}
      <Result r={result} />
      {preview && (
        <>
          <p className="muted small">
            This is what would be imported. {preview.lines.filter((l) => !l.ownerIds.length).length > 0 && "Lines with no seller yet count toward the company target only; pick a seller after importing."}
          </p>
          <PlanGrid plan={preview} team={team} canEdit={false} month={month} editable={false} />
        </>
      )}
    </div>
  );
}

export function TargetsPanel({ plan, team, canEdit, month }: { plan: SalesPlan; team: TeamPerson[]; canEdit: boolean; month: string }) {
  const imported = plan.importedAt
    ? `Imported by ${plan.importedBy ?? "an admin"}, ${new Date(plan.importedAt).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })} PT.`
    : null;
  return (
    <div className="section" style={{ gap: 20 }}>
      <div className="section card" style={{ gap: 12 }}>
        <h2>Sales plan</h2>
        <p className="muted">
          Each seller&apos;s new ARR target by month, from the company&apos;s financial model. The model&apos;s ramp is built in:
          a new seller&apos;s first months are lower. A seller&apos;s own line is their target on leaderboards and zones; a shared
          channel counts for the line only. The company target is every line, seats with no seller yet included. Short is the
          target minus closed won.
        </p>
        {imported && <p className="muted small">{imported}</p>}
        {plan.lines.length ? (
          <PlanGrid plan={plan} team={team} canEdit={canEdit} month={month} editable />
        ) : (
          <p className="notice">No targets yet.{canEdit ? " Paste the seller table from the model below." : " An admin imports them from the financial model."}</p>
        )}
      </div>
      {canEdit && <ImportForm team={team} month={month} />}
    </div>
  );
}
