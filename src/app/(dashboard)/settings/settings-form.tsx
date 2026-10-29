"use client";

import { startTransition, useActionState, useState, useTransition } from "react";
import type { ForecastSettings, Role } from "@/lib/forecast/engine";
import { money } from "@/lib/format";
import { FUNNEL_LABELS, type FunnelBaselines, type RigorSettings } from "@/lib/settings";
import { ROLES, SELLER_ROLES, STAGE_FIELDS, TIMING_FIELDS } from "@/lib/settings-form";
import { saveSettings, setTeamRemoved, type InviteState, type SaveState } from "./actions";

export type TeamRow = {
  ownerId: number;
  fullName: string;
  displayName: string;
  email: string | null;
  role: Role | null; // null: new in HubSpot, not set up yet
  rampStart: string; // "YYYY-MM" or ""
  rampLabel: string; // "Month 2 of 6", "", …
  gmail: { ok: boolean; text: string } | null;
  /** Whether Home's email data check covers them. */
  emailCheck: boolean;
  active: boolean;
};

const pct = (v: number) => String(Math.round(v * 10000) / 100);
const leaderboards = (role: Role | null) => ({
  calling: role === "rep" ? "Yes" : "No",
  revenue: role === "rep" || role === "enterprise" ? "Yes" : role === "leadership" ? "No, team total only" : "No",
});

function NumberInput(props: { name: string; defaultValue: string | number; label: string; disabled: boolean; suffix?: string; width?: number; prefix?: string }) {
  return (
    <span style={{ whiteSpace: "nowrap" }}>
      {props.prefix}
      <input
        name={props.name}
        aria-label={props.label}
        defaultValue={props.defaultValue}
        disabled={props.disabled}
        inputMode="decimal"
        className="input"
        style={{ width: props.width ?? 72, minHeight: 40, textAlign: "right", display: "inline-block" }}
      />
      {props.suffix}
    </span>
  );
}

/**
 * One tab's form with its own Save: only that tab's fields are sent, so
 * saving the team never touches the forecast rules and the other way round.
 */
function ScopedForm({ scope, canEdit, label, children }: { scope: "team" | "rules"; canEdit: boolean; label: string; children: React.ReactNode }) {
  const [state, action, pending] = useActionState<SaveState, FormData>(saveSettings, {});
  const save = (
    <button type="submit" className="btn btn-primary" disabled={pending}>
      {pending ? "Saving…" : `Save ${label}`}
    </button>
  );
  return (
    <form
      // Submitting through onSubmit (not the action prop) stops React from
      // clearing the form afterwards, so an admin's edits survive a rejected save.
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
      className="section"
      style={{ gap: 24 }}
      noValidate
    >
      <input type="hidden" name="scope" value={scope} />
      {canEdit && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "flex-end" }}>
          <div aria-live="polite" style={{ flex: "1 1 300px" }}>
            {state.message && <p className="notice notice-good">{state.message}</p>}
            {state.errors && (
              <div role="alert" className="notice">
                <strong>Nothing was saved. Fix these first:</strong>
                <ul style={{ margin: "6px 0 0", paddingLeft: 20 }}>
                  {state.errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {save}
        </div>
      )}
      {children}
      {canEdit && <div style={{ display: "flex", justifyContent: "flex-end" }}>{save}</div>}
    </form>
  );
}

/**
 * Remove (or restore) one person on the Team tab. A plain button, not a form:
 * it sits inside the team's own form, and forms can't be nested.
 */
function RemoveButton({ ownerId, name, restore }: { ownerId: number; name: string; restore?: boolean }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<InviteState>({});
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 4 }}>
      <button
        type="button"
        className="btn-link"
        style={{ minHeight: 32, padding: 0, textAlign: "left", color: restore ? undefined : "var(--bad)" }}
        disabled={pending}
        onClick={() => {
          if (!restore && !window.confirm(`Remove ${name} from the team? They'll be off every leaderboard and target; their deals still count in the company total. You can restore them below the table.`)) return;
          start(async () => setResult(await setTeamRemoved(ownerId, !restore)));
        }}
      >
        {pending ? "Saving…" : restore ? `Restore ${name}` : "Remove"}
      </button>
      {result.error && <span role="alert" className="warn small">{result.error}</span>}
    </span>
  );
}

/** Who is on the sales team: role, ramp start and the names the dashboard uses. */
export function TeamForm(props: { canEdit: boolean; month: string; team: TeamRow[]; removed: { ownerId: number; fullName: string }[] }) {
  const { canEdit } = props;
  const newPeople = props.team.filter((t) => t.role === null && t.active);
  return (
    <ScopedForm scope="team" canEdit={canEdit} label="team">
      <section className="section card">
        <p className="muted">
          People are picked up automatically from HubSpot and matched to Aircall by email. Role and ramp start month
          decide their target and which leaderboards they appear on.
        </p>
        {newPeople.map((p) => (
          <p key={p.ownerId} className="notice">
            <strong>New person found:</strong> {p.fullName} ({p.email ?? "no email"}) is in HubSpot but has no role yet, so
            they aren&apos;t on any leaderboard. {canEdit ? "Pick a role below and save." : "An admin can set them up."}
          </p>
        ))}
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Short name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Ramp starts</th>
                <th>{props.month}</th>
                <th>Calling leaderboard</th>
                <th>Revenue leaderboard</th>
                <th>Gmail logging</th>
                {canEdit && <th>Remove</th>}
              </tr>
            </thead>
            <tbody>
              {props.team.map((t) => {
                const lb = leaderboards(t.role);
                return (
                  <tr key={t.ownerId}>
                    <td style={{ fontWeight: 500, whiteSpace: "nowrap" }}>
                      <input type="hidden" name={`team.${t.ownerId}.email`} value={t.email ?? ""} />
                      <input
                        name={`team.${t.ownerId}.fullName`}
                        aria-label={`Full name for ${t.fullName || t.email}`}
                        defaultValue={t.fullName}
                        disabled={!canEdit}
                        className="input"
                        style={{ minWidth: 150, minHeight: 40 }}
                      />
                    </td>
                    <td>
                      <input
                        name={`team.${t.ownerId}.displayName`}
                        aria-label={`Short name for ${t.fullName}`}
                        defaultValue={t.displayName}
                        disabled={!canEdit}
                        className="input"
                        style={{ width: 110, minHeight: 40 }}
                      />
                    </td>
                    <td className="muted">{t.email ?? ""}</td>
                    <td>
                      <select
                        name={`team.${t.ownerId}.role`}
                        aria-label={`Role for ${t.fullName}`}
                        defaultValue={t.role ?? ""}
                        disabled={!canEdit}
                        className="input"
                        style={{ minHeight: 40, width: 170 }}
                      >
                        {t.role === null && <option value="">Choose a role…</option>}
                        {ROLES.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        type="month"
                        name={`team.${t.ownerId}.rampStart`}
                        aria-label={`Ramp start month for ${t.fullName}`}
                        defaultValue={t.rampStart}
                        disabled={!canEdit}
                        className="input"
                        style={{ width: 170, minHeight: 40 }}
                      />
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>{t.rampLabel}</td>
                    <td>{lb.calling}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{lb.revenue}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {(t.role === null || SELLER_ROLES.includes(t.role)) && (
                        <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 40 }}>
                          <input
                            type="checkbox"
                            name={`team.${t.ownerId}.emailCheck`}
                            defaultChecked={t.emailCheck}
                            disabled={!canEdit}
                            aria-label={`Check ${t.fullName}'s email logging`}
                            style={{ width: 18, height: 18, accentColor: "var(--ink)" }}
                          />
                          <span className={t.gmail && !t.gmail.ok ? "warn" : t.emailCheck ? undefined : "muted"}>{t.gmail?.text ?? "Check"}</span>
                        </label>
                      )}
                    </td>
                    {canEdit && (
                      <td>
                        <RemoveButton ownerId={t.ownerId} name={t.fullName || t.email || "them"} />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {props.removed.length > 0 && (
          <p className="muted small" style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", alignItems: "center" }}>
            <span>Removed ({props.removed.length}):</span>
            {props.removed.map((r) => (canEdit ? <RemoveButton key={r.ownerId} ownerId={r.ownerId} name={r.fullName} restore /> : <span key={r.ownerId}>{r.fullName}</span>))}
          </p>
        )}
        <p className="muted small">
          Remove takes someone who has left off the list and every leaderboard; their deals still count in the company total.
          Ramp month 1 is the month in &ldquo;Ramp starts&rdquo;. For someone who starts after the 15th, set it to the
          following month. Onboarding team, Customer Success team and &ldquo;Not on dashboard&rdquo; aren&apos;t on any sales
          leaderboard and have no target; any sales deals they own still count in the company total. Untick Gmail logging for someone who owns deals but doesn&apos;t log their email in HubSpot, so
          Home&apos;s data check doesn&apos;t flag them.
        </p>
      </section>

    </ScopedForm>
  );
}

/** Stage chances, timing, ramp targets, funnel baselines and the warning rules. */
export function RulesForm(props: { canEdit: boolean; forecast: ForecastSettings; funnel: FunnelBaselines; rigor: RigorSettings }) {
  const { canEdit, forecast, funnel, rigor } = props;
  const year = (role: "rep" | "enterprise") =>
    Array.from({ length: 12 }, (_, i) => forecast.rampTargets[role][Math.min(i, 5)]).reduce((a, b) => a + b, 0);
  return (
    <ScopedForm scope="rules" canEdit={canEdit} label="rules">
      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(460px, 100%), 1fr))", gap: 20 }}>
        <div className="section card" style={{ overflowX: "auto" }}>
          <h2>Stages</h2>
          <p className="muted">
            Chance of closing feeds Expected. Typical days to close decides each deal&apos;s timing status. HubSpot&apos;s
            own percentages are ignored. Expected and Ceiling count deals from Demo Scheduled onwards, so Qualified Opp
            isn&apos;t counted.
          </p>
          <table className="num-table">
            <thead>
              <tr>
                <th>Stage</th>
                <th>Chance of closing</th>
                <th>Typical days to close</th>
              </tr>
            </thead>
            <tbody>
              {STAGE_FIELDS.map((s) => (
                <tr key={s.key}>
                  <td>{s.label}</td>
                  <td>
                    {s.counted ? (
                      <NumberInput
                        name={`stage.${s.key}.probability`}
                        label={`${s.label} chance of closing, percent`}
                        defaultValue={pct(forecast.stages[s.key].probability)}
                        disabled={!canEdit}
                        suffix=" %"
                      />
                    ) : (
                      <>
                        <input type="hidden" name={`stage.${s.key}.probability`} value={pct(forecast.stages[s.key].probability)} />
                        <span className="muted">Not counted</span>
                      </>
                    )}
                  </td>
                  <td>
                    {s.hasDays ? (
                      <NumberInput
                        name={`stage.${s.key}.typicalDays`}
                        label={`${s.label} typical days to close`}
                        defaultValue={forecast.stages[s.key].typicalDays ?? ""}
                        disabled={!canEdit}
                        suffix=" days"
                      />
                    ) : (
                      <span className="muted">Not used</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="section card" style={{ overflowX: "auto" }}>
          <h2>Timing status</h2>
          <p className="muted">Chance a deal lands this month, by its timing status.</p>
          <table className="num-table">
            <thead>
              <tr>
                <th>Status</th>
                <th>Lands this month</th>
              </tr>
            </thead>
            <tbody>
              {TIMING_FIELDS.map((t) => (
                <tr key={t.key}>
                  <td>{t.label}</td>
                  <td>
                    {"counted" in t && !t.counted ? (
                      <>
                        <input type="hidden" name={`timing.${t.key}`} value={pct(forecast.timing[t.key])} />
                        <span className="muted">Not counted</span>
                      </>
                    ) : (
                      <NumberInput
                        name={`timing.${t.key}`}
                        label={`${t.label}, chance it lands this month, percent`}
                        defaultValue={pct(forecast.timing[t.key])}
                        disabled={!canEdit}
                        suffix=" %"
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="section card" style={{ overflowX: "auto" }}>
          <h2>Ramp targets</h2>
          <p className="muted">Monthly ACV target by how many months someone has been on the team.</p>
          <table className="num-table">
            <thead>
              <tr>
                <th>Ramp month</th>
                <th>Sales rep</th>
                <th>Enterprise</th>
              </tr>
            </thead>
            <tbody>
              {[1, 2, 3, 4, 5, 6].map((m) => (
                <tr key={m}>
                  <td>{m === 6 ? "Month 6 onward" : `Month ${m}`}</td>
                  {(["rep", "enterprise"] as const).map((role) => (
                    <td key={role}>
                      <NumberInput
                        name={`ramp.${role}.${m}`}
                        label={`${role === "rep" ? "Sales rep" : "Enterprise"} month ${m} target, dollars`}
                        defaultValue={forecast.rampTargets[role][m - 1]}
                        disabled={!canEdit}
                        prefix="$"
                        width={110}
                      />
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="total-row">
                <td>First 12 months</td>
                <td>{money(year("rep"))}</td>
                <td>{money(year("enterprise"))}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="section card" style={{ overflowX: "auto" }}>
          <h2>Funnel baselines</h2>
          <p className="muted">What each rep&apos;s funnel is compared against on Home.</p>
          <table className="num-table">
            <thead>
              <tr>
                <th>Step</th>
                <th>Baseline</th>
              </tr>
            </thead>
            <tbody>
              {(Object.keys(FUNNEL_LABELS) as (keyof FunnelBaselines)[]).map((k) => (
                <tr key={k}>
                  <td>{FUNNEL_LABELS[k]}</td>
                  <td>
                    <NumberInput name={`funnel.${k}`} label={`${FUNNEL_LABELS[k]} baseline, percent`} defaultValue={pct(funnel[k])} disabled={!canEdit} suffix=" %" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="section card" style={{ overflowX: "auto" }}>
          <h2>Rules</h2>
          <table className="num-table wrap-first">
            <tbody>
              <tr>
                <td>Who can mark a deal Pushed / inactive</td>
                <td>The deal owner, plus admins</td>
              </tr>
              <tr>
                <td>Deal with no Amount in HubSpot counted at</td>
                <td>
                  <NumberInput name="missingAmountMonthly" label="Monthly fee assumed for a deal with no Amount, dollars" defaultValue={forecast.missingAmountMonthly} disabled={!canEdit} prefix="$" suffix=" a month" width={80} />
                </td>
              </tr>
              <tr>
                <td>Last touch warning levels</td>
                <td>
                  {[1, 2, 3].map((i) => (
                    <NumberInput key={i} name={`rigor.touch.${i}`} label={`Last touch warning level ${i}, days`} defaultValue={rigor.touchWarningDays[i - 1]} disabled={!canEdit} width={56} suffix={i < 3 ? ", " : " days"} />
                  ))}
                </td>
              </tr>
              <tr>
                <td>Stuck: more than this long in one stage</td>
                <td>
                  <NumberInput name="rigor.stuckDays" label="Days in one stage before a deal is stuck" defaultValue={rigor.stuckDays} disabled={!canEdit} suffix=" days" />
                </td>
              </tr>
              <tr>
                <td>Past due: this long after Demo Held without closing</td>
                <td>
                  <NumberInput name="rigor.pastDueDays" label="Days after Demo Held before a deal is past due" defaultValue={rigor.pastDueDaysAfterDemoHeld} disabled={!canEdit} suffix=" days" />
                </td>
              </tr>
              <tr>
                <td>Time zone for all dates</td>
                <td>US Pacific</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

    </ScopedForm>
  );
}
