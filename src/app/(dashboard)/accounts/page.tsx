import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { loadAccount, searchDeals } from "@/lib/activity/account";
import { FLAG_LABELS } from "@/lib/activity/rigor";
import { CALL_OUTCOMES } from "@/lib/hubspot/dispositions";
import { createClient } from "@/lib/supabase/server";
import { Timeline } from "./timeline";
import { Loading } from "@/components/loading";

export const metadata: Metadata = { title: "Accounts" };

type Search = Promise<{ deal?: string; q?: string }>;

const LEVEL_STYLE = [
  {},
  { background: "#fbe7c6", color: "#4a2a0e" },
  { background: "#f6cdb0", color: "#4a1e05" },
  { background: "#e9a7a0", color: "#4a0f0a" },
];

function SearchBox({ q }: { q: string }) {
  return (
    <form action="/accounts" className="field card" role="search">
      <label htmlFor="acct-search">Find an account</label>
      <div style={{ display: "flex", gap: 8, maxWidth: 560 }}>
        <input id="acct-search" name="q" type="search" defaultValue={q} placeholder="Search by deal or company name" className="input" />
        <button type="submit" className="btn">
          Search
        </button>
      </div>
    </form>
  );
}

async function Results({ q }: { q: string }) {
  const db = await createClient();
  const [deals, members] = await Promise.all([searchDeals(db, q), db.from("team_members").select("hubspot_owner_id, display_name")]);
  const nameOf = new Map((members.data ?? []).map((m) => [m.hubspot_owner_id as number, m.display_name as string]));
  return (
    <section className="section">
      <h2>{q ? `Deals matching “${q}”` : "All deals"}</h2>
      {deals.length === 0 ? (
        <p className="muted">No deals match. Try part of the name, for example &ldquo;Inn&rdquo;.</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Deal</th>
                <th>Stage</th>
                <th>Owner</th>
              </tr>
            </thead>
            <tbody>
              {deals.map((d) => (
                <tr key={d.id}>
                  <td>
                    <Link href={`/accounts?deal=${d.id}`}>{d.name}</Link>
                  </td>
                  <td>{d.stage}</td>
                  <td>{d.ownerId !== null ? (nameOf.get(d.ownerId) ?? "") : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {deals.length === 100 && <p className="muted small">Showing the first 100. Search to narrow it down.</p>}
    </section>
  );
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
              {a.deal.amountMonthly === null ? <span className="warn">No amount set</span> : `$${a.deal.amountMonthly.toLocaleString("en-US")}/mo, $${(a.deal.amountMonthly * 12).toLocaleString("en-US")} ACV`}
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">Owner</div>
            <div className="stat-value">{a.deal.owner}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Last touch</div>
            <div className="stat-value">
              <span style={{ padding: a.deal.open && a.touchLevel ? "2px 10px" : 0, borderRadius: 999, ...(a.deal.open ? LEVEL_STYLE[a.touchLevel] : {}) }}>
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
        From the dashboard&apos;s copy of HubSpot, refreshed every 15 minutes (press Refresh now for the latest). Includes
        everything logged on this deal, its contacts and its company. All times Pacific.
      </p>
    </>
  );
}

async function Content({ searchParams }: { searchParams: Search }) {
  const { deal, q } = await searchParams;
  const dealId = Number(deal);
  return (
    <>
      <SearchBox q={q ?? ""} />
      <Suspense key={`${deal ?? ""}|${q ?? ""}`} fallback={<Loading label={deal ? "Loading the account" : "Loading deals"} lines={6} />}>
        {deal && Number.isSafeInteger(dealId) ? <AccountView dealId={dealId} /> : <Results q={q ?? ""} />}
      </Suspense>
    </>
  );
}

export default function AccountsPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Loading label="Loading accounts" lines={6} />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}
