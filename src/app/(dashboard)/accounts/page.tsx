import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { loadAccount } from "@/lib/activity/account";
import { loadActivity } from "@/lib/activity/load";
import { FLAG_LABELS } from "@/lib/activity/rigor";
import { activityLine } from "@/lib/activity/text";
import { money } from "@/lib/format";
import { CALL_OUTCOMES } from "@/lib/hubspot/dispositions";
import { cachedDealCompanies } from "@/lib/data/cached";
import { createClient } from "@/lib/supabase/server";
import { pacificDateKey } from "@/lib/time/pacific";
import { DealTable, type DealRow } from "./deal-table";
import { Timeline } from "./timeline";
import { Loading } from "@/components/loading";

export const metadata: Metadata = { title: "Accounts" };

type Search = Promise<{ deal?: string }>;

// Every deal in a filterable, sortable table (the list view).
async function AllDeals() {
  // Per-request data: render at request time, never at build.
  await connection();
  const [{ deals, rigor }, companies] = await Promise.all([loadActivity(), cachedDealCompanies()]);
  const companyOf = new Map(companies);

  const rows: DealRow[] = deals.map((d) => ({
    id: d.id,
    name: d.name,
    company: companyOf.get(d.id) ?? null,
    stage: d.stage,
    stageLabel: d.stageLabel,
    open: d.open,
    ownerId: d.ownerId,
    owner: d.owner,
    acv: d.acv,
    createdAt: d.createdAt ? pacificDateKey(d.createdAt) : null,
    lastTouchAt: d.lastTouch ? pacificDateKey(d.lastTouch.at) : null,
    lastTouchText: d.lastTouch ? `${activityLine(d.lastTouch)}${d.lastTouch.ownerName ? `, ${d.lastTouch.ownerName}` : ""}` : null,
    daysSinceTouch: d.daysSinceTouch,
    touchLevel: d.touchLevel,
    nextStep: d.nextStepLabel,
    flags: d.flags.map((f) => FLAG_LABELS[f]),
    timingLabel: d.timingLabel,
  }));
  return <DealTable deals={rows} touchLevels={rigor.touchWarningDays} />;
}

async function AccountView({ dealId }: { dealId: number }) {
  const a = await loadAccount(await createClient(), dealId);
  if (!a) {
    return (
      <p className="notice">
        That deal isn&apos;t in the dashboard. It may have been deleted or merged in HubSpot. <Link href="/accounts">See all deals</Link>
      </p>
    );
  }
  const place = [a.company?.city, a.company?.state].filter(Boolean).join(", ");
  const subtitle = [
    a.company?.name && a.company.name !== a.deal.name ? a.company.name : null,
    place || null,
    a.mainContact ? `Main contact ${a.mainContact.name}${a.mainContact.jobTitle ? `, ${a.mainContact.jobTitle}` : ""}` : "No contact linked to this deal in HubSpot",
    a.contactCount > 1 ? `${a.contactCount} contacts` : null,
  ].filter(Boolean);
  const outcomes = Object.entries(a.last30.byOutcome)
    .map(([k, n]) => `${n} ${(CALL_OUTCOMES[k] ?? "other").toLowerCase()}`)
    .join(", ");
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

  return (
    <>
      <section className="section" style={{ gap: 16 }}>
        <div>
          <h1>{a.deal.name}</h1>
          <div className="muted">{subtitle.join(". ")}</div>
          {a.flags.length > 0 && <div className="warn small" style={{ marginTop: 4 }}>{a.flags.map((f) => FLAG_LABELS[f]).join(", ")}</div>}
        </div>
        <div className="stat-row">
          <div className="stat">
            <div className="stat-label">Stage</div>
            <div className="stat-value">{a.deal.stageLabel}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Deal value</div>
            <div className="stat-value">
              {a.deal.amountMonthly === null ? <span className="warn">No amount set</span> : `${money(a.deal.amountMonthly)}/mo, ${money(a.deal.amountMonthly * 12)} ACV`}
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">Owner</div>
            <div className="stat-value">{a.deal.owner}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Last touch</div>
            <div className="stat-value">
              <span className={a.deal.open && a.touchLevel ? `level level-${a.touchLevel}` : undefined} style={a.deal.open && a.touchLevel ? { fontSize: "inherit", padding: "2px 10px" } : undefined}>
                {a.daysSinceTouch === null ? "Never" : a.daysSinceTouch === 0 ? "Today" : `${a.daysSinceTouch} day${a.daysSinceTouch === 1 ? "" : "s"} ago`}
              </span>
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">Days in stage</div>
            <div className="stat-value">{a.daysInStage ?? ""}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Next step</div>
            <div className={a.nextStepLabel || !a.deal.open ? "stat-value" : "stat-value warn"}>{a.nextStepLabel ?? (a.deal.open ? "None scheduled" : "Closed")}</div>
          </div>
        </div>
        <div style={{ color: "var(--ink-2)" }}>
          Last 30 days: {plural(a.last30.calls, "call")}
          {outcomes ? ` (${outcomes})` : ""}, {plural(a.last30.emails, "email")}, {plural(a.last30.meetings, "meeting")}.
        </div>
      </section>
      <Timeline items={a.timeline} />
      {a.timelineCapped && <p className="muted small">Showing the latest 200 activities. The figures at the top cover everything.</p>}
      <p className="muted small">
        From the dashboard&apos;s copy of HubSpot, refreshed every 15 minutes (press the sync time at the top for the latest). Includes
        everything logged on this deal, its contacts and its company. All times Pacific.
      </p>
    </>
  );
}

async function Content({ searchParams }: { searchParams: Search }) {
  const { deal } = await searchParams;
  const dealId = Number(deal);
  if (deal && Number.isSafeInteger(dealId)) {
    return (
      <>
        <Link href="/accounts" className="back-link">
          ← All deals
        </Link>
        <Suspense key={deal} fallback={<Loading label="Loading the account" lines={6} />}>
          <AccountView dealId={dealId} />
        </Suspense>
      </>
    );
  }
  return (
    <Suspense fallback={<Loading label="Loading deals" lines={8} />}>
      <AllDeals />
    </Suspense>
  );
}

export default function AccountsPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Loading label="Loading accounts" lines={6} />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}
