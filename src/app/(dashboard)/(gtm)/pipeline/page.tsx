import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { LATE_STAGES, OPEN_STAGES, STAGE_LABELS, TIMING_LABELS, type DealForecast } from "@/lib/forecast/engine";
import { loadForecastView } from "@/lib/forecast/load";
import { money, monthEndLabel, monthName, percentOf, rate, shortDate } from "@/lib/format";
import { pipelineHealth, SINGLE_PROPERTY_MAX_MONTHLY } from "@/lib/metrics/pipeline-health";
import { stageEvents } from "@/lib/metrics/stage-entries";
import { requireSection } from "@/lib/auth";
import { readDeals, readStageHistory } from "@/lib/data/base";
import { AgainstPlan } from "./against-plan";
import { ForecastChart } from "./forecast-chart";
import { OpenDeals, type DealRow } from "./open-deals";
import { InfoTip } from "@/components/info-tip";
import { Loading } from "@/components/loading";

export const metadata: Metadata = { title: "Pipeline" };

// Below this share of target, a rep's Expected or Ceiling is shown in warning colour.
const LOW_SHARE = 0.25;

function Share({ label, value, target }: { label: string; value: number; target: number | null }) {
  if (!target) return <td />;
  return (
    <td data-label={label} className={value / target < LOW_SHARE ? "warn" : undefined}>
      {percentOf(value, target)}
    </td>
  );
}

async function Forecast() {
  // Per-request data: render at request time, never at build.
  await connection();
  const [{ forecast: f, owners, overrides, settings }, deals] = await Promise.all([loadForecastView(), readDeals()]);
  // HubSpot's Deal Source (Glamping Show, VRMA, DAI), for the open deals' filter.
  const sourceOf = new Map(deals.map((d) => [d.id, d.deal_source]));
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
      source: sourceOf.get(d.id) ?? null,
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
        <div className="card-head">
          <h1>{month} forecast</h1>
          <InfoTip>
            <span>Expected and Ceiling count open deals from Demo Scheduled onwards; Qualified Opps aren&apos;t included.</span>
            <span>Expected adds closed deals to each open deal&apos;s ACV times its stage probability and its chance of landing this month. Ceiling assumes every one of those deals signs, unless it is pushed or inactive.</span>
            <span>HubSpot close dates are not used. ACV is the HubSpot Amount (monthly fee) times 12.</span>
          </InfoTip>
        </div>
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
            <div className="stat-label">Plan target</div>
            <div className="headline-value">{money(target)}</div>
          </div>
        </div>
      </section>

      <Suspense fallback={<Loading label="Loading the plan" lines={4} />}>
        <AgainstPlan />
      </Suspense>

      <section className="section">
        <h2>Forecast by rep</h2>
        <ForecastChart members={memberRows} month={month} />
        <div className="table-scroll">
          <table className="num-table phone-cards">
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
                  <td data-label="Ramp month" className="left">
                    {m.rampMonth ? `Month ${m.rampMonth}${m.role === "enterprise" ? ", enterprise" : ""}` : "Not started"}
                  </td>
                  <td data-label={`${month} target`}>{m.target === null ? "" : money(m.target)}</td>
                  <td data-label="Closed">{money(m.closed)}</td>
                  <td data-label="Expected" className="strong">{money(m.expected)}</td>
                  <Share label="Expected vs target" value={m.expected} target={m.target} />
                  <td data-label="Ceiling">{money(m.ceiling)}</td>
                  <Share label="Ceiling vs target" value={m.ceiling} target={m.target} />
                </tr>
              ))}
              <tr>
                <td className="muted">Leadership ({leaderNames.join(", ")})</td>
                <td data-label="Ramp month" className="left muted">No target</td>
                <td />
                <td data-label="Closed">{money(f.leadership.closed)}</td>
                <td data-label="Expected" className="strong">{money(f.leadership.expected)}</td>
                <td />
                <td data-label="Ceiling">{money(f.leadership.ceiling)}</td>
                <td />
              </tr>
              {f.other.deals > 0 && (
                <tr>
                  <td className="muted">Other owners</td>
                  <td data-label="Ramp month" className="left muted">No target</td>
                  <td />
                  <td data-label="Closed">{money(f.other.closed)}</td>
                  <td data-label="Expected" className="strong">{money(f.other.expected)}</td>
                  <td />
                  <td data-label="Ceiling">{money(f.other.ceiling)}</td>
                  <td />
                </tr>
              )}
              <tr className="total-row">
                <td>Company</td>
                <td />
                <td data-label={`${month} target`}>{money(target)}</td>
                <td data-label="Closed">{money(f.company.closed)}</td>
                <td data-label="Expected">{money(f.company.expected)}</td>
                <td data-label="Expected vs target">{percentOf(f.company.expected, target)}</td>
                <td data-label="Ceiling">{money(f.company.ceiling)}</td>
                <td data-label="Ceiling vs target">{percentOf(f.company.ceiling, target)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <OpenDeals
        rows={rows}
        missingAmount={`${money(settings.missingAmountMonthly)}/mo`}
        howCounted={
          <>
            <span>On pace: entered stage plus typical days lands by month end. Past pace: longer than typical in stage. Stalled: more than double typical.</span>
            <span>Pushed / inactive: marked by hand by the deal owner or an admin, from the deal in Deals → Needs attention.</span>
            <span>
              Typical days ({LATE_STAGES.map((s) => `${STAGE_LABELS[s]} ${settings.stages[s as "demo_held"].typicalDays}`).join(", ")}) and the percentages are set in Settings.
            </span>
          </>
        }
      />

      <section className="section">
        <div className="card-head">
          <h2>Open pipeline by stage</h2>
          <InfoTip>
            <span>Pipeline ACV is every open deal&apos;s ACV. Weighted is pipeline ACV times stage probability.</span>
            <span>Coverage compares the weighted pipeline with what is still needed to reach this month&apos;s target.</span>
          </InfoTip>
        </div>
        <div className="table-scroll">
          <table className="num-table phone-cards">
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
                  <td data-label="Deals">{s.deals}</td>
                  <td data-label="Pipeline ACV">{money(s.pipelineAcv)}</td>
                  <td data-label="Weighted">{money(s.weighted)}</td>
                  <td data-label="Expected this month">{money(s.expected)}</td>
                  <td data-label="Ceiling">{money(s.ceiling)}</td>
                </tr>
              ))}
              <tr className="total-row">
                <td>Total</td>
                <td data-label="Deals">{totals.deals}</td>
                <td data-label="Pipeline ACV">{money(totals.acv)}</td>
                <td data-label="Weighted">{money(f.byStage.reduce((s, x) => s + x.weighted, 0))}</td>
                <td data-label="Expected this month">{money(totals.expected)}</td>
                <td data-label="Ceiling">{money(totals.ceiling)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="muted small">
          {!target
            ? "No plan target this month, so there's no coverage to show."
            : f.coverage === null
            ? "This month's target is already met."
            : `Coverage: weighted pipeline is ${f.coverage.toFixed(2)}× the ${money(target - f.company.closed)} still needed this month.`}
        </p>
      </section>
    </>
  );
}

async function Health() {
  // Per-request data: render at request time, never at build.
  await connection();
  await requireSection("sales");
  const [history, deals] = await Promise.all([readStageHistory(), readDeals()]);
  const h = pipelineHealth(stageEvents(history), new Map(deals.map((d) => [d.id, { stage: d.stage_id, amountMonthly: d.amount }])));
  const avg = (x: { count: number; average: number | null }) => (x.average === null ? "No deals yet" : money(x.average));

  return (
    <section className="section">
      <div className="card-head">
        <h2>Pipeline health, all time</h2>
        <InfoTip>
          <span>Single property means a monthly fee of {money(SINGLE_PROPERTY_MAX_MONTHLY)} or less; anything higher counts as a group.</span>
          <span>A deal created straight at a later stage counts as having passed through the stages before it. HubSpot history starts in July 2026.</span>
        </InfoTip>
      </div>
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
      {h.acv.noAmount > 0 && (
        <p className="muted small">
          {h.acv.noAmount} won deal{h.acv.noAmount === 1 ? " has" : "s have"} no Amount and {h.acv.noAmount === 1 ? "is" : "are"} left out of the averages.
        </p>
      )}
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
