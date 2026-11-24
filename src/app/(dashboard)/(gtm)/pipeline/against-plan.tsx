import Link from "next/link";
import { connection } from "next/server";
import { loadForecastDeals, loadForecastView } from "@/lib/forecast/load";
import { money, monthName, rate } from "@/lib/format";
import { readStageHistory } from "@/lib/data/base";
import { firstArrivals, stageEvents } from "@/lib/metrics/stage-entries";
import { MIN_DEMOS_FOR_RATE, workingDaysLeft, type CloseRate } from "@/lib/targets/plan";
import { COHORT_DAYS, demoCohorts, linesAgainstPlan, planByMonth } from "@/lib/targets/shortfall";
import { pacificDateKey } from "@/lib/time/pacific";
import { InfoTip } from "@/components/info-tip";

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthShort = (m: string) => `${MONTH_ABBR[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const count = (n: number | null) => (n === null ? "–" : n.toLocaleString("en-US"));
const perDay = (n: number | null) => (n === null ? "–" : n === 0 ? "0" : n < 10 ? n.toFixed(1) : String(Math.round(n)));

function RateCell({ r }: { r: CloseRate | null }) {
  if (!r) return <td data-label="Demo to close">–</td>;
  return (
    <td data-label="Demo to close">
      {r.from === "actual" && r.rate === 0 ? "No wins yet" : rate(r.rate)}{" "}
      <span className="muted small">{r.from === "actual" ? `theirs, ${r.demos} demos` : "model"}</span>
    </td>
  );
}

/**
 * This month against the sales plan, line by line (Settings → Targets), and
 * the plan month by month. Short is target minus closed won.
 */
export async function AgainstPlan() {
  await connection();
  const now = new Date();
  const today = pacificDateKey(now);
  const [{ forecast: f, owners, plan, settings }, deals, history] = await Promise.all([loadForecastView(), loadForecastDeals(), readStageHistory()]);

  if (!plan.lines.length) {
    return (
      <section className="section">
        <h2>Against the plan</h2>
        <p className="notice">
          No sales plan yet. An admin imports each seller&apos;s monthly targets from the financial model in{" "}
          <Link href="/settings?tab=targets">Settings → Targets</Link>.
        </p>
      </section>
    );
  }

  const days = workingDaysLeft(today);
  const cohorts = demoCohorts(firstArrivals(stageEvents(history)), new Map(deals.map((d) => [d.id, { ownerId: d.ownerId, stage: d.stage }])), today);
  const lines = linesAgainstPlan(f.lines, cohorts, days).sort((a, b) => b.short - a.short || b.target - a.target);
  const won = deals.filter((d) => d.stage === "closed_won").map((d) => ({ acv: (d.amountMonthly ?? settings.missingAmountMonthly) * 12, closedOn: d.closedOn }));
  const byMonth = planByMonth(plan, won, f.month);
  const target = f.company.target;
  const short = Math.max(0, target - f.company.closed);
  // Closed won this month by owners on no plan line (leadership, other owners, anyone without a line).
  const onLines = new Set(lines.flatMap((l) => l.ownerIds));
  const offPlanClosed = f.deals.filter((d) => d.timing === "closed" && (d.ownerId === null || !onLines.has(d.ownerId))).reduce((s, d) => s + d.expected, 0);
  const sellersOf = (ids: number[]) => (ids.length ? ids.map((id) => owners.get(id)?.name ?? `Owner ${id}`).join(", ") : null);
  const month = monthName(f.month);

  return (
    <section className="section" style={{ gap: 14 }}>
      <div className="card-head">
        <h2>{month} against the plan</h2>
        <InfoTip>
          <span>Targets are each line&apos;s new ARR for the month in the financial model (Settings → Targets), its ramp included.</span>
          <span>Short is the target minus closed won. Expected and Ceiling are shown for context; they don&apos;t reduce what&apos;s short.</span>
          <span>
            Customers to close the gap use the line&apos;s average ARR per customer from the model. Demos use the sellers&apos; own demo-to-close rate when they have
            {` ${MIN_DEMOS_FOR_RATE}`} or more demos that first reached Demo Held {COHORT_DAYS.to} to {COHORT_DAYS.from} days ago; otherwise the model&apos;s rate.
          </span>
          <span>Demos a working day spread the demos over the {days} working days (Monday to Friday) left this month, today included.</span>
        </InfoTip>
      </div>

      <div className="headline">
        <div>
          <div className="stat-label">Plan target</div>
          <div className="headline-value">{money(target)}</div>
        </div>
        <div>
          <div className="stat-label">Closed</div>
          <div className="headline-value">{money(f.company.closed)}</div>
        </div>
        <div>
          <div className="stat-label">Short</div>
          <div className={`headline-value${short > 0 ? " warn" : ""}`}>{short > 0 ? money(short) : target > 0 ? "Target met" : "No target"}</div>
        </div>
        <div>
          <div className="stat-label">Working days left</div>
          <div className="headline-value">{days}</div>
        </div>
      </div>

      <div className="table-scroll">
        <table className="num-table phone-cards">
          <thead>
            <tr>
              <th>Line</th>
              <th className="left">Seller</th>
              <th>Target</th>
              <th>Closed</th>
              <th>Short</th>
              <th>Expected</th>
              <th>Customers to close it</th>
              <th>Demos needed</th>
              <th>Demos a working day</th>
              <th>Demo to close</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.key}>
                <td style={{ fontWeight: 500 }}>{l.name}</td>
                <td data-label="Seller" className="left">
                  {sellersOf(l.ownerIds) ?? <span className="muted">No seller yet</span>}
                </td>
                <td data-label="Target">{l.target === 0 ? "-" : money(l.target)}</td>
                <td data-label="Closed">{money(l.closed)}</td>
                <td data-label="Short" className={l.short > 0 ? "warn strong" : undefined}>
                  {l.short > 0 ? money(l.short) : l.target > 0 ? "Met" : "-"}
                </td>
                <td data-label="Expected">{money(l.expected)}</td>
                <td data-label="Customers to close it">{count(l.customers)}</td>
                <td data-label="Demos needed">{count(l.demos)}</td>
                <td data-label="Demos a working day">{perDay(l.demosPerDay)}</td>
                <RateCell r={l.rate} />
              </tr>
            ))}
            {offPlanClosed > 0 && (
              <tr>
                <td className="muted">Not on a plan line</td>
                <td data-label="Seller" className="left muted">Owners with no line</td>
                <td />
                <td data-label="Closed">{money(offPlanClosed)}</td>
                <td colSpan={6} />
              </tr>
            )}
            <tr className="total-row">
              <td>Company</td>
              <td />
              <td data-label="Target">{money(target)}</td>
              <td data-label="Closed">{money(f.company.closed)}</td>
              <td data-label="Short">{short > 0 ? money(short) : target > 0 ? "Met" : "-"}</td>
              <td data-label="Expected">{money(f.company.expected)}</td>
              <td colSpan={4} />
            </tr>
          </tbody>
        </table>
      </div>
      <p className="muted small">
        A line short of target needs that many more customers this month; a line with no seller yet still counts toward the company target. Lines and sellers are set in{" "}
        <Link href="/settings?tab=targets">Settings → Targets</Link>.
      </p>

      <h3>The plan month by month</h3>
      <div className="table-scroll">
        <table className="num-table phone-cards">
          <thead>
            <tr>
              <th>Month</th>
              <th>Plan target</th>
              <th>Closed</th>
              <th>Short or ahead</th>
              <th>Of target</th>
            </tr>
          </thead>
          <tbody>
            {byMonth.map((m) => {
              const diff = m.closed === null ? null : m.closed - m.target;
              return (
                <tr key={m.month} className={m.month === f.month ? "strong" : undefined} aria-current={m.month === f.month ? "date" : undefined}>
                  <td>
                    {monthShort(m.month)}
                    {m.month === f.month && <span className="muted small"> (so far)</span>}
                  </td>
                  <td data-label="Plan target">{money(m.target)}</td>
                  <td data-label="Closed">{m.closed === null ? "" : money(m.closed)}</td>
                  <td data-label="Short or ahead" className={diff !== null && diff < 0 ? "warn" : undefined}>
                    {diff === null ? "" : diff < 0 ? `${money(-diff)} short` : diff > 0 ? `${money(diff)} ahead` : "On target"}
                  </td>
                  <td data-label="Of target">{m.closed === null || !m.target ? "" : rate(m.closed / m.target)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
