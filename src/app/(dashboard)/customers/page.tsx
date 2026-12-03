import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Loading } from "@/components/loading";
import { mySections } from "@/lib/auth";
import { WARNING_LABELS } from "@/lib/customers/build";
import { loadCustomers } from "@/lib/customers/load";
import { loadCustomerPage } from "@/lib/customers/page";
import { readSegment, type SegmentId } from "@/lib/customers/segments";
import { loadSuggestions } from "@/lib/customers/suggestions";
import { money, shortDate } from "@/lib/format";
import { hubspotDealUrl } from "@/lib/hubspot/links";
import { ownerOptions } from "@/lib/owners";
import { createClient } from "@/lib/supabase/server";
import { Timeline } from "../(gtm)/deals/timeline";
import { AccountDetails } from "../account/account-details";
import delivery from "../onboarding/delivery.module.css";
import { BackLink } from "./back-link";
import { CustomerChecklist } from "./checklist";
import { AskCell, CustomersScreen } from "./customers-screen";
import { CustomerTickets } from "./tickets";

export const metadata: Metadata = { title: "Customer Success" };

type Search = Promise<{ company?: string; customer?: string; segment?: string }>;

// Customer Success: every deal in the CS Pipeline with its checklist of asks
// and its quarterly checklist, or one customer's whole account (?customer=ID).
async function AllCustomers({ segment }: { segment: SegmentId }) {
  // Per-request data: render at request time, never at build.
  await connection();
  const [{ customers, waiting, stages, tasks, checklists, ticketCounts, noSegment }, sections, owners] = await Promise.all([loadCustomers(undefined, segment), mySections(), ownerOptions()]);
  // Only this segment's customers' suggestions.
  const suggestions = await loadSuggestions(await createClient(), customers.map((c) => c.id));
  return (
    <CustomersScreen
      key={segment}
      segment={segment}
      noSegment={noSegment}
      customers={customers}
      waiting={waiting}
      stages={stages}
      tasks={tasks}
      checklists={checklists}
      ticketCounts={ticketCounts}
      suggestions={suggestions.items}
      suggestionTotal={suggestions.total}
      ticketOwners={owners}
      canSeeDelivery={sections.includes("delivery")}
    />
  );
}

async function CustomerView({ id }: { id: number }) {
  const db = await createClient();
  const [page, sections, suggestions, owners] = await Promise.all([loadCustomerPage(db, id), mySections(), loadSuggestions(db, id), ownerOptions()]);
  if (!page) {
    return (
      <p className="notice">
        That customer isn&apos;t in the dashboard. Its deal may have been deleted, merged or moved out of the CS Pipeline in HubSpot. <Link href="/customers">See all customers</Link>
      </p>
    );
  }
  const { customer: c, checklist, contacts } = page;
  const subtitle = [
    page.company?.name && page.company.name !== c.name ? page.company.name : null,
    page.property?.place ?? null,
    contacts[0] ? `Main contact ${contacts[0].name}${contacts[0].jobTitle ? `, ${contacts[0].jobTitle}` : ""}` : "No contact linked in HubSpot",
    contacts.length > 1 ? `${contacts.length} contacts` : null,
  ].filter(Boolean);

  return (
    <>
      <section className="section" style={{ gap: 16 }}>
        <div>
          <h1>{c.name}</h1>
          <div className="muted">{subtitle.join(". ")}</div>
          {c.warnings.length > 0 && (
            <div className="warn small" style={{ marginTop: 4 }}>
              {c.warnings.map((w) => WARNING_LABELS[w]).join(", ")}
            </div>
          )}
        </div>
        <div className="stat-row">
          <div className="stat">
            <div className="stat-label">Stage</div>
            <div className={c.warnings.includes("at_risk") ? "stat-value warn" : "stat-value"}>{c.stageLabel}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Owner</div>
            <div className={c.owner ? "stat-value" : "stat-value warn"}>{c.owner ?? "Not set"}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Live since</div>
            <div className={c.liveSince ? "stat-value" : "stat-value muted"}>{c.liveSince ? shortDate(c.liveSince) : "Not set"}</div>
          </div>
          <div className="stat">
            <div className="stat-label">MRR</div>
            <div className={page.mrr === null ? "stat-value muted" : "stat-value"}>{page.mrr === null ? "Not set" : money(page.mrr)}</div>
          </div>
          <div className="stat">
            <div className="stat-label">This quarter</div>
            <div className="stat-value">{checklist && checklist.total ? `${checklist.done} of ${checklist.total} done` : <span className="muted">No tasks</span>}</div>
          </div>
        </div>
        <div className={delivery.related}>
          {c.onboardingDeal ? (
            <span>
              {/* The project's page is in Onboarding; without it, the name alone. */}
              Onboarding: {sections.includes("delivery") ? <Link href={`/onboarding?project=${c.onboardingDeal.id}`}>{c.onboardingDeal.name}</Link> : c.onboardingDeal.name}
            </span>
          ) : (
            <span className="muted">No onboarding deal linked</span>
          )}
          {page.salesDeal && <span>Sales deal: {sections.includes("sales") ? <Link href={`/deals?deal=${page.salesDeal.id}`}>{page.salesDeal.name}</Link> : page.salesDeal.name}</span>}
          {page.company && <Link href={`/account?company=${page.company.id}`}>Account page</Link>}
          <a href={hubspotDealUrl(c.id)} target="_blank" rel="noreferrer">
            Open in HubSpot
          </a>
        </div>
      </section>

      <CustomerTickets dealId={c.id} tickets={page.tickets} suggestions={suggestions.items} owners={owners} defaultOwnerId={c.ownerId} />

      <div className="section" style={{ gap: 8 }}>
        <h2>Quarterly checklist</h2>
        {checklist ? <CustomerChecklist dealId={c.id} checklist={checklist} /> : <p className="muted small">No checklist for this customer.</p>}
      </div>

      <div className="section" style={{ gap: 8 }}>
        <h2>Asks</h2>
        <div className="stat-row">
          {c.asks.map((a) => (
            <div key={a.key} className="stat">
              <div className="stat-label">{a.label}</div>
              <div className="stat-value">
                <AskCell ask={a} />
              </div>
            </div>
          ))}
        </div>
        <p className="muted small">Set on the CS deal in HubSpot: each ask&apos;s status and the date it was asked.</p>
      </div>

      <AccountDetails property={page.property} purchase={page.purchase} contacts={contacts} counts={page.counts} />
      <Timeline items={page.timeline} ticketTarget={{ dealId: c.id, owners, defaultOwnerId: c.ownerId }} />
      {page.timelineCapped && <p className="muted small">Showing the latest 200 activities for each deal.</p>}
      <p className="muted small">
        From the dashboard&apos;s copy of HubSpot, refreshed every 15 minutes. Includes everything logged on this CS deal, the onboarding and sales deals it came from, their contacts and their company. All times Pacific.
      </p>
    </>
  );
}

async function Content({ searchParams }: { searchParams: Search }) {
  // A customer's page became the account page; old links keep working.
  const { company, customer, segment } = await searchParams;
  if (company && /^\d+$/.test(company)) redirect(`/account?company=${company}`);
  const id = Number(customer);
  if (customer && Number.isSafeInteger(id)) {
    return (
      <>
        <BackLink />
        <Suspense key={customer} fallback={<Loading label="Loading the customer" lines={6} />}>
          <CustomerView id={id} />
        </Suspense>
      </>
    );
  }
  return (
    <Suspense fallback={<Loading label="Loading customers" lines={8} />}>
      <AllCustomers segment={readSegment(segment)} />
    </Suspense>
  );
}

export default function CustomersPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Loading label="Loading customers" lines={6} />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}
