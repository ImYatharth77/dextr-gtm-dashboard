import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { InfoTip } from "@/components/info-tip";
import { Loading } from "@/components/loading";
import type { Section } from "@/lib/access";
import { mySections } from "@/lib/auth";
import type { AttentionItem, CompanyData, Team } from "@/lib/company/build";
import { loadCompany } from "@/lib/company/load";
import { AT_RISK_STAGE } from "@/lib/customers/load";
import { money, monthName } from "@/lib/format";
import styles from "./home.module.css";

export const metadata: Metadata = { title: "Home" };

// Home, for admins: the money, where every deal and customer is
// across Sales, Delivery and Customers, the hand-offs nobody has picked up,
// and what needs attention in each team.

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const TEAM_LABELS: Record<Team, string> = { sales: "GTM", delivery: "Onboarding", customers: "Customer Success" };

/** Where a lifecycle step opens, for people who see that section. */
const STEP_LINKS: Record<string, { section: Section; href: string }> = {
  pipeline: { section: "sales", href: "/deals" },
  won_waiting: { section: "delivery", href: "/onboarding?view=waiting" },
  onboarding: { section: "delivery", href: "/onboarding" },
  handed_waiting: { section: "customers", href: "/customers?view=waiting" },
  live: { section: "customers", href: "/customers" },
  at_risk: { section: "customers", href: `/customers?stage=${AT_RISK_STAGE}` },
};

function itemHref(a: AttentionItem, sections: Section[]): string | null {
  if (!sections.includes(a.team)) return null;
  if (a.team === "sales") return `/deals?deal=${a.id}`;
  if (a.team === "delivery") return `/onboarding?project=${a.id}`;
  return a.companyId ? `/account?company=${a.companyId}` : "/customers";
}

function Money({ m, month }: { m: CompanyData["money"]; month: string }) {
  const n = m.netNew;
  const signed = (x: number) => `${x < 0 ? "−" : "+"}${money(Math.abs(x))}`;
  return (
    <div className="stat-row">
      <div className="stat">
        <div className="stat-label">Live MRR</div>
        <div className="stat-value">{money(m.liveMrr)}</div>
        <div className="muted small">
          {plural(m.liveCustomers, "live customer")}
          {m.liveWithoutAmount ? <span className="warn">, {m.liveWithoutAmount} with no Amount</span> : null}
        </div>
      </div>
      <div className="stat">
        <div className="stat-label">Contracted, not live</div>
        <div className="stat-value">{money(m.contractedMrr)}</div>
        <div className="muted small">
          {plural(m.contractedDeals, "won deal")}
          {m.contractedWithoutAmount ? <span className="warn">, {m.contractedWithoutAmount} with no Amount</span> : null}
        </div>
      </div>
      <div className="stat">
        <div className="stat-label">Net new MRR, {monthName(month)}</div>
        <div className={n.net < 0 ? "stat-value warn" : "stat-value"}>{signed(n.net)}</div>
        <div className="muted small">
          {signed(n.newMrr)} new, {signed(n.expansionMrr)} expansion, {signed(-n.churnedMrr)} churned
        </div>
      </div>
      <div className="stat">
        <div className="stat-label">Forecast vs target, {monthName(month)}</div>
        <div className="stat-value">
          {money(m.forecast.expected)} <span className="muted small">of {money(m.forecast.target)}</span>
        </div>
        <div className="muted small">
          {money(m.forecast.closed)} closed (ACV)
          {m.forecast.target > m.forecast.closed && <span className="warn">, {money(m.forecast.target - m.forecast.closed)} short</span>}
        </div>
      </div>
    </div>
  );
}

async function Content() {
  // Per-request data: render at request time, never at build.
  await connection();
  const [data, sections] = await Promise.all([loadCompany(), mySections()]);
  const { money: m, lifecycle, gaps, attention, month } = data;
  const byTeam = (["customers", "delivery", "sales"] as Team[]).map((t) => [t, attention.filter((a) => a.team === t)] as const);

  return (
    <>
      <section className="section" style={{ gap: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <h1>Home</h1>
          <InfoTip>
            <span>MRR is a deal&apos;s Amount, the monthly fee. Live MRR adds up the Amount on every CS deal that isn&apos;t Churned, so Customer Success keeps it current (an upsell changes it).</span>
            <span>Contracted, not live: won sales deals (new business) whose customer has no CS deal yet, found through the onboarding deal or the company they share.</span>
            <span>
              Net new MRR this month: new business won, plus expansion (sales deals with Deal type Existing business), minus the MRR of customers moved to Churned. Expansion deals stay out of the sales forecast and targets. Months and days are Pacific.
            </span>
            <span>Forecast vs target: this month&apos;s sales forecast and the team&apos;s ramp targets, in ACV, as on Pipeline.</span>
          </InfoTip>
        </div>
        <Money m={m} month={month} />
      </section>

      <section className="section" style={{ gap: 12 }}>
        <h2>Where everything is</h2>
        <div className={styles.strip} role="list" aria-label="Lifecycle">
          {lifecycle.map((s) => {
            const link = STEP_LINKS[s.key];
            const body = (
              <>
                <span className={styles.stepTeam}>{TEAM_LABELS[s.team]}</span>
                <span className="small">{s.label}</span>
                <span className={s.warn ? `${styles.stepCount} warn` : styles.stepCount}>{s.count}</span>
                {s.mrr !== null && <span className={styles.stepMrr}>{money(s.mrr)} MRR</span>}
              </>
            );
            return link && sections.includes(link.section) ? (
              <Link key={s.key} href={link.href} className={styles.step} role="listitem">
                {body}
              </Link>
            ) : (
              <div key={s.key} className={styles.step} role="listitem">
                {body}
              </div>
            );
          })}
        </div>
      </section>

      <section className="section" style={{ gap: 12 }}>
        <h2>Hand-offs nobody has picked up</h2>
        <div className={styles.gaps}>
          <div className={styles.gap}>
            <h3 className="small">Won, no onboarding deal</h3>
            {gaps.wonWaiting.length ? (
              <ul>
                {gaps.wonWaiting.slice(0, 6).map((w) => (
                  <li key={w.id}>
                    <span>{sections.includes("delivery") ? <Link href="/onboarding?view=waiting">{w.name}</Link> : w.name}</span>
                    <span className={w.daysSinceWon !== null && w.daysSinceWon > 7 ? "warn small" : "muted small"}>{w.daysSinceWon === null ? "" : `${plural(w.daysSinceWon, "day")} since won`}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">Every won deal has an onboarding deal.</p>
            )}
            {gaps.wonWaiting.length > 6 && <p className="muted small">And {gaps.wonWaiting.length - 6} more.</p>}
          </div>
          <div className={styles.gap}>
            <h3 className="small">Handed to CS, no CS deal</h3>
            {gaps.handedWaiting.length ? (
              <ul>
                {gaps.handedWaiting.slice(0, 6).map((w) => (
                  <li key={w.id}>
                    <span>{sections.includes("customers") ? <Link href="/customers?view=waiting">{w.name}</Link> : w.name}</span>
                    <span className={w.daysSinceHanded !== null && w.daysSinceHanded > 7 ? "warn small" : "muted small"}>{w.daysSinceHanded === null ? "" : `${plural(w.daysSinceHanded, "day")} since handed over`}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">Every onboarding deal handed to CS has a CS deal.</p>
            )}
            {gaps.handedWaiting.length > 6 && <p className="muted small">And {gaps.handedWaiting.length - 6} more.</p>}
          </div>
        </div>
      </section>

      <section className="section" style={{ gap: 12 }}>
        <h2>Needs attention</h2>
        {attention.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Team</th>
                  <th>Name</th>
                  <th>Owner</th>
                  <th>Why</th>
                </tr>
              </thead>
              <tbody>
                {byTeam.flatMap(([, items]) =>
                  items.map((a) => {
                    const href = itemHref(a, sections);
                    return (
                      <tr key={`${a.team}:${a.id}`}>
                        <td>
                          <span className={styles.team}>{TEAM_LABELS[a.team]}</span>
                        </td>
                        <td>{href ? <Link href={href}>{a.name}</Link> : a.name}</td>
                        <td>{a.owner ?? <span className="muted">None</span>}</td>
                        <td className="warn small">{a.issues.join(", ")}</td>
                      </tr>
                    );
                  }),
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="notice notice-good">Nothing needs attention right now.</p>
        )}
        <p className="muted small">Customers and onboarding projects with any warning, and the most urgent open sales deals. Each team&apos;s tab has the rest.</p>
      </section>
    </>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<Loading label="Loading home" lines={8} />}>
      <Content />
    </Suspense>
  );
}
