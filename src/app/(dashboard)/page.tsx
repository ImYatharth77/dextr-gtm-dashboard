import { connection } from "next/server";
import { Suspense } from "react";
import { ComingSoon } from "@/components/coming-soon";
import { formatPacificDay, formatPacificStamp, pacificMonthName, periodRange } from "@/lib/time/pacific";

// Shows the Pacific periods the dashboard will use, so the time handling can be
// checked by eye before any data arrives.
async function Periods() {
  await connection();
  const now = new Date();
  const week = periodRange("week", now);
  const lastDayOfWeek = new Date(week.end.getTime() - 1);

  return (
    <div className="stat-row">
      <div className="stat">
        <div className="stat-label">Now</div>
        <div className="stat-value">{formatPacificStamp(now)}</div>
      </div>
      <div className="stat">
        <div className="stat-label">Today</div>
        <div className="stat-value">{formatPacificDay(now)}</div>
      </div>
      <div className="stat">
        <div className="stat-label">This week (Sunday to Saturday)</div>
        <div className="stat-value">
          {formatPacificDay(week.start)} to {formatPacificDay(lastDayOfWeek)}
        </div>
      </div>
      <div className="stat">
        <div className="stat-label">This month</div>
        <div className="stat-value">{pacificMonthName(now)}</div>
      </div>
    </div>
  );
}

export default function HomePage() {
  return (
    <>
      <ComingSoon title="Team activity" phase="phase 5, after the HubSpot and Aircall syncs (phases 2 and 3)">
        Home will show team totals for today, this week and this month, the calling leaderboard, the team funnel
        against baseline, and revenue against ramp target.
      </ComingSoon>
      <section className="section">
        <h2>Periods the dashboard will use</h2>
        <Suspense fallback={<div className="stat-row" style={{ minHeight: 72 }} />}>
          <Periods />
        </Suspense>
        <p className="muted small">
          Today, this week and this month run midnight to midnight Pacific time, whatever time zone the rep works in.
        </p>
      </section>
    </>
  );
}
