import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { WARNING_LABELS, type Warning } from "@/lib/delivery/build";
import { loadDelivery } from "@/lib/delivery/load";

// Delivery on Home, at the bottom: where every property in onboarding is,
// and what needs doing. The Delivery tab has the detail.

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ALL_WARNINGS = (Object.keys(WARNING_LABELS) as Warning[]).join(",");

export async function DeliverySection() {
  const { summary: s } = await loadDelivery();
  return (
    <section className="section" id="delivery" style={{ gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <h2>Delivery</h2>
        <InfoTip>
          <span>Properties in HubSpot&apos;s Onboarding Pipeline, by stage. Need attention: no delivery owner, past the target date, Off track, or no call, email or meeting for over a week.</span>
          <span>Waiting: won sales deals with no onboarding deal yet. Won to go-live: the average Pacific days from the sales deal&apos;s win to first reaching Go-live.</span>
        </InfoTip>
      </div>
      <div className="stat-row">
        <Link href="/delivery" className="stat" style={{ color: "inherit", textDecoration: "none" }}>
          <div className="stat-label">In onboarding</div>
          <div className="stat-value">{s.open}</div>
        </Link>
        <Link href={`/delivery?view=list&warn=${ALL_WARNINGS}`} className="stat" style={{ color: "inherit", textDecoration: "none" }}>
          <div className="stat-label">Need attention</div>
          <div className={s.needsAttention ? "stat-value warn" : "stat-value"}>{s.needsAttention}</div>
        </Link>
        <Link href="/delivery?view=waiting" className="stat" style={{ color: "inherit", textDecoration: "none" }}>
          <div className="stat-label">Won, waiting for onboarding</div>
          <div className={s.waiting ? "stat-value warn" : "stat-value"}>{s.waiting}</div>
        </Link>
        <div className="stat">
          <div className="stat-label">Won to go-live, on average</div>
          <div className={s.avgDaysToGoLive === null ? "stat-value muted" : "stat-value"}>{s.avgDaysToGoLive === null ? "None live yet" : plural(s.avgDaysToGoLive, "day")}</div>
        </div>
      </div>
      {s.open > 0 && (
        <div style={{ color: "var(--ink-2)" }}>
          {s.byStage
            .filter((x) => x.count)
            .map((x) => `${x.count} in ${x.label}`)
            .join(", ")}
          .
        </div>
      )}
    </section>
  );
}
