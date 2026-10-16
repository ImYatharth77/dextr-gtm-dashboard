import type { Metadata } from "next";
import { Suspense } from "react";
import { LATE_STAGES, OPEN_STAGES, STAGE_LABELS, TIMING_LABELS, type DealForecast } from "@/lib/forecast/engine";
import { loadForecastView } from "@/lib/forecast/load";
import { money, monthEndLabel, monthName, percentOf, rate, shortDate } from "@/lib/format";
import { pipelineHealth, SINGLE_PROPERTY_MAX_MONTHLY } from "@/lib/metrics/pipeline-health";
import { stageEvents } from "@/lib/metrics/stage-entries";
import { readAll } from "@/lib/read-all";
import { createClient } from "@/lib/supabase/server";
import { OpenDeals, type DealRow } from "./open-deals";
import { Loading } from "@/components/loading";

export const metadata: Metadata = { title: "Pipeline" };

// Below this share of target, a rep's Expected or Ceiling is shown in warning colour.
const LOW_SHARE = 0.25;

function Share({ value, target }: { value: number; target: number | null }) {
  if (!target) return <td />;
  return <td className={value / target < LOW_SHARE ? "warn" : undefined}>{percentOf(value, target)}</td>;
}

async function Forecast() {
  const { forecast: f, owners, overrides, settings } = await loadForecastView(await createClient());
  const month = monthName(f.month);
  const target = f.company.target;

  const memberRows = [...f.members].sort((a, b) => (b.target ?? 0) - (a.target ?? 0) || b.expected - a.expected);
  const leaderNames = [...owners.values()].filter((o) => o.role === "leadership").map((o) => o.displayName);

  const stageOrder = (d: DealForecast) => OPEN_STAGES.length - OPEN_STAGES.indexOf(d.stage);
  const openDeals = f.deals
    .filter((d) => d.stage !== "closed_won")
    .sort((a, b) => stageOrder(a) - stageOrder(b) || b.expected - a.expected || b.acv - a.acv);
  const rows: DealRow[] = openDeals.map((d) => {
    const override = overrides.get(d.id);
    return {
      id: d.id,
      name: d.name,
      owner: (d.ownerId !== null && owners.get(d.ownerId)?.name) || "Unknown owner",
      stage: STAGE_LABELS[d.stage],
      acv: money(d.acv),
      noAmount: d.noAmount,
      entered: shortDate(d.enteredStageOn),
      days: d.daysInStage,
      timing: d.timing,
      timingLabel: d.timing === "pushed_inactive" && override?.setByName ? `Pushed / inactive (marked by ${override.setByName})` : TIMING_LABELS[d.timing],
      chance: rate(d.chance),
      probability: rate(d.probability),
      expected: money(d.expected),
      ceiling: money(d.ceiling),
    };
  });

  const totals = f.byStage.reduce(
    (t, s) => ({ deals: t.deals + s.deals, acv: t.acv + s.pipelineAcv, expected: t.expected + s.expected, ceiling: t.ceiling + s.ceiling }),
    { deals: 0, acv: 0, expected: 0, ceiling: 0 },
  );

  return (
    <>
      <section className="section" style={{ gap: 14 }}>
        <h1>{month} forecast</h1>
        <div className="headline">
          <div>
            <div className="stat-label">Closed</div>
            <div className="headline-value">{money(f.company.closed)}</div>
            <div className="stat-label">{percentOf(f.company.closed, target)} of target</div>
          </div>
          <div>
            <div className="stat-label">Expected by {monthEndLabel(f.month)}</div>
            <div className="headline-value">{money(f.company.expected)}</div>
            <div className="stat-label">{percentOf(f.company.expected, target)} of target</div>
          </div>
          <div>
            <div className="stat-label">Ceiling</div>
            <div className="headline-value">{money(f.company.ceiling)}</div>
            <div className="stat-label">{percentOf(f.company.ceiling, target)} of target</div>
          </div>
          <div>
            <div className="stat-label">Team target</div>
            <div className="headline-value">{money(target)}</div>
          </div>
        </div>
        <p style={{ color: "var(--ink-2)", maxWidth: 860 }}>
          Both count open deals from Demo Scheduled onwards; Qualified Opps aren&apos;t included. Expected adds closed
          deals to each open deal&apos;s ACV times its stage probability and its chance of landing this month. Ceiling
          assumes every one of those deals signs, unless it is pushed or inactive. HubSpot close dates are not used. ACV
          is the HubSpot Amount (monthly fee) times 12.
        </p>
      </section>

      <section className="section">
        <h2>Forecast by rep</h2>
        <div className="table-scroll">
          <table className="num-table">
            <thead>
              <tr>
                <th>Rep</th>
                <th className="left">Ramp month</th>
                <th>{month} target</th>
                <th>Closed</th>
                <th>Expected</th>
                <th>Expected vs target</th>
                <th>Ceiling</th>
                <th>Ceiling vs target</th>
              </tr>
            </thead>
            <tbody>
              {memberRows.map((m) => (
                <tr key={m.ownerId}>
                  <td style={{ fontWeight: 500 }}>{m.name}</td>
                  <td className="left">
                    {m.rampMonth ? `Month ${m.rampMonth}${m.role === "enterprise" ? ", enterprise" : ""}` : "Not started"}
                  </td>
                  <td>{m.target === null ? "" : money(m.target)}</td>
                  <td>{money(m.closed)}</td>
                  <td className="strong">{money(m.expected)}</td>
                  <Share value={m.expected} target={m.target} />
                  <td>{money(m.ceiling)}</td>
                  <Share value={m.ceiling} target={m.target} />
                </tr>
              ))}
              <tr>
                <td className="muted">Leadership ({leaderNames.join(", ")})</td>
                <td className="left muted">No target</td>
                <td />
                <td>{money(f.leadership.closed)}</td>
                <td className="strong">{money(f.leadership.expected)}</td>
                <td />
                <td>{money(f.leadership.ceiling)}</td>
                <td />
              </tr>
              {f.other.deals > 0 && (
                <tr>
                  <td className="muted">Other owners</td>
                  <td className="left muted">No target</td>
                  <td />
                  <td>{money(f.other.closed)}</td>
                  <td className="strong">{money(f.other.expected)}</td>
                  <td />
                  <td>{money(f.other.ceiling)}</td>
                  <td />
                </tr>
              )}
              <tr className="total-row">
                <td>Company</td>
                <td />
                <td>{money(target)}</td>
                <td>{money(f.company.closed)}</td>
                <td>{money(f.company.expected)}</td>
                <td>{percentOf(f.company.expected, target)}</td>
                <td>{money(f.company.ceiling)}</td>
                <td>{percentOf(f.company.ceiling, target)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <OpenDeals rows={rows} missingAmountLabel={`No amount, counted at ${money(settings.missingAmountMonthly)}/mo`} />
      <p className="muted small" style={{ marginTop: -12, padding: "0 4px" }}>
        On pace: entered stage plus typical days lands by month end. Past pace: longer than typical in stage. Stalled:
        more than double typical. Pushed / inactive: marked by hand by the deal owner or an admin on the Activity screen.
        Typical days ({LATE_STAGES.map((s) => `${STAGE_LABELS[s]} ${settings.stages[s as "demo_held"].typicalDays}`).join(", ")}) and the
        percentages are set in Settings.
      </p>

      <section className="section">
        <h2>Open pipeline by stage</h2>
        <div className="table-scroll">
          <table className="num-table">
            <thead>
              <tr>
                <th>Stage</th>
                <th>Deals</th>
                <th>Pipeline ACV</th>
                <th>Weighted</th>
                <th>Expected this month</th>
                <th>Ceiling</th>
              </tr>
            </thead>
            <tbody>
              {f.byStage.map((s) => (
                <tr key={s.stage}>
                  <td>{STAGE_LABELS[s.stage]}</td>
                  <td>{s.deals}</td>
                  <td>{money(s.pipelineAcv)}</td>
                  <td>{money(s.weighted)}</td>
                  <td>{money(s.expected)}</td>
                  <td>{money(s.ceiling)}</td>
                </tr>
              ))}
              <tr className="total-row">
                <td>Total</td>
                <td>{totals.deals}</td>
                <td>{money(totals.acv)}</td>
                <td>{money(f.byStage.reduce((s, x) => s + x.weighted, 0))}</td>
                <td>{money(totals.expected)}</td>
                <td>{money(totals.ceiling)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="muted small">
          Weighted is pipeline ACV times stage probability.{" "}
          {f.coverage === null
            ? "This month's target is already met."
            : `Coverage: weighted pipeline is ${f.coverage.toFixed(2)}× the ${money(target - f.company.closed)} still needed this month.`}
        </p>
      </section>
    </>
  );
}

async function Health() {
  const db = await createClient();
  const history: { deal_id: number; stage_id: string; entered_at: string }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("hubspot_deal_stage_history").select("deal_id, stage_id, entered_at").order("deal_id").order("entered_at").order("stage_id").range(from, from + 999);
    if (error) throw new Error(`Couldn't read stage history: ${error.message}`);
    history.push(...data);
    if (data.length < 1000) break;
  }
  const deals = await readAll<{ id: number; stage_id: string | null; amount: number | null }>(db, "hubspot_deals", "id, stage_id, amount", ["id"], [["archived", false]]);
  const h = pipelineHealth(stageEvents(history), new Map(deals.map((d) => [d.id, { stage: d.stage_id, amountMonthly: d.amount }])));
  const avg = (x: { count: number; average: number | null }) => (x.average === null ? "No deals yet" : money(x.average));

  return (
    <section className="section">
      <h2>Pipeline health, all time</h2>
      <div className="stat-row">
        <div className="stat">
          <div className="stat-label">Win rate after a demo</div>
          <div className="stat-value">{h.winRate === null ? "–" : rate(h.winRate)}</div>
          <div className="muted small">
            {h.won} won, {h.lostAfterDemo} lost after Demo Held
          </div>
        </div>
        <div className="stat">
          <div className="stat-label">Average ACV, single property</div>
          <div className="stat-value">{avg(h.acv.single)}</div>
          <div className="muted small">{h.acv.single.count} won deals</div>
        </div>
        <div className="stat">
          <div className="stat-label">Average ACV, group</div>
          <div className="stat-value">{avg(h.acv.group)}</div>
          <div className="muted small">{h.acv.group.count} won deals</div>
        </div>
        <div className="stat">
          <div className="stat-label">Sales cycle (median)</div>
          <div className="stat-value">{h.salesCycleDays === null ? "–" : `${h.salesCycleDays} days`}</div>
          <div className="muted small">Demo Held to Closed Won, {h.salesCycleDeals} deals</div>
        </div>
      </div>
      <p className="muted small">
        Single property means a monthly fee of {money(SINGLE_PROPERTY_MAX_MONTHLY)} or less; anything higher counts as a
        group. {h.acv.noAmount ? `${h.acv.noAmount} won deal${h.acv.noAmount === 1 ? " has" : "s have"} no Amount and ${h.acv.noAmount === 1 ? "is" : "are"} left out of the averages. ` : ""}
        A deal created straight at a later stage counts as having passed through the stages before it. HubSpot history
        starts in July 2026.
      </p>
    </section>
  );
}

export default function PipelinePage() {
  return (
    <>
      <Suspense fallback={<Loading label="Loading the forecast" lines={6} />}>
        <Forecast />
      </Suspense>
      <Suspense fallback={<Loading label="Loading pipeline health" />}>
        <Health />
      </Suspense>
    </>
  );
}
