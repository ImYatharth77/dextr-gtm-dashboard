import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Loading } from "@/components/loading";
import { mySections } from "@/lib/auth";
import { ASK_STATUS_LABELS, WARNING_LABELS } from "@/lib/customers/build";
import { KIND_LABELS, type LifecycleDeal } from "@/lib/customers/lifecycle";
import { loadCustomers } from "@/lib/customers/load";
import { loadCustomerPage } from "@/lib/customers/page";
import { money, shortDate } from "@/lib/format";
import { hubspotDealUrl } from "@/lib/hubspot/links";
import { createClient } from "@/lib/supabase/server";
import type { Section } from "@/lib/access";
import { Timeline } from "../deals/timeline";
import delivery from "../delivery/delivery.module.css";
import { CustomersScreen } from "./customers-screen";
import styles from "./customers.module.css";

export const metadata: Metadata = { title: "Customers" };

type Search = Promise<{ company?: string }>;

// Customers: every deal in the CS Pipeline with its checklist of asks, or one
// customer's page (?company=ID): every deal on the company across Sales,
// Onboarding and CS, and one timeline covering them all.
async function AllCustomers() {
  // Per-request data: render at request time, never at build.
  await connection();
  const [{ customers, waiting, stages }, sections] = await Promise.all([loadCustomers(), mySections()]);
  return <CustomersScreen customers={customers} waiting={waiting} stages={stages} canSeeDelivery={sections.includes("delivery")} />;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The deal's page elsewhere in the dashboard, when this person sees that section. */
function dealHref(d: LifecycleDeal, sections: Section[]): string | null {
  if (d.kind === "sales" && sections.includes("sales")) return `/deals?deal=${d.id}`;
  if (d.kind === "onboarding" && sections.includes("delivery")) return `/delivery?project=${d.id}`;
  return null;
}

function keyDate(d: LifecycleDeal): string {
  if (d.kind === "sales") return d.wonAt ? `Won ${shortDate(d.wonAt)}` : "";
  if (d.kind === "onboarding") return d.targetDate ? `Target ${shortDate(d.targetDate)}` : "";
  return d.liveSince ? `Live since ${shortDate(d.liveSince)}` : "";
}

async function CustomerView({ id }: { id: number }) {
  const [page, sections] = await Promise.all([loadCustomerPage(await createClient(), id), mySections()]);
  if (!page) {
    return (
      <p className="notice">
        That company isn&apos;t in the dashboard. It may have been deleted or merged in HubSpot. <Link href="/customers">See all customers</Link>
      </p>
    );
  }
  const { company, contacts, deals, status, cs } = page;
  const place = [company.city, company.state].filter(Boolean).join(", ");
  const subtitle = [place || null, company.domain, status ? `Now in ${KIND_LABELS[status.kind]}: ${status.stageLabel}` : "No deals linked in HubSpot"].filter(Boolean);
  const main = cs.find((c) => !c.churned) ?? cs[0];

  return (
    <>
      <section className="section" style={{ gap: 16 }}>
        <div>
          <h1>{company.name}</h1>
          <div className="muted">{subtitle.join(". ")}</div>
          {main && main.warnings.length > 0 && <div className="warn small" style={{ marginTop: 4 }}>{main.warnings.map((w) => WARNING_LABELS[w]).join(", ")}</div>}
        </div>

        {main && (
          <div className="stat-row">
            <div className="stat">
              <div className="stat-label">CS stage</div>
              <div className={main.warnings.includes("at_risk") ? "stat-value warn" : "stat-value"}>{main.stageLabel}</div>
            </div>
            <div className="stat">
              <div className="stat-label">CS owner</div>
              <div className={main.owner ? "stat-value" : "stat-value warn"}>{main.owner ?? "Not set"}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Live since</div>
              <div className={main.liveSince ? "stat-value" : "stat-value muted"}>{main.liveSince ? shortDate(main.liveSince) : "Not set"}</div>
            </div>
            {main.asks.map((a) => (
              <div className="stat" key={a.key}>
                <div className="stat-label">{a.label}</div>
                <div className={a.overdue ? "stat-value warn" : a.status === "not_yet" ? "stat-value muted" : "stat-value"}>{ASK_STATUS_LABELS[a.status]}</div>
                {a.askedOn && <div className={a.overdue ? `${styles.askDate} warn` : styles.askDate}>Asked {shortDate(a.askedOn)}</div>}
              </div>
            ))}
          </div>
        )}

        {deals.length > 0 ? (
          <div className="section" style={{ gap: 8 }}>
            <h2>Deals</h2>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Pipeline</th>
                    <th>Deal</th>
                    <th>Stage</th>
                    <th>Owner</th>
                    <th>When</th>
                    <th style={{ textAlign: "right" }}>ACV</th>
                    <th>
                      <span className="sr-only">HubSpot</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {deals.map((d) => {
                    const href = dealHref(d, sections);
                    return (
                      <tr key={d.id}>
                        <td>{KIND_LABELS[d.kind]}</td>
                        <td>
                          {href ? (
                            <Link href={href} className={delivery.nameLink}>
                              {d.name}
                            </Link>
                          ) : (
                            <span className={delivery.nameLink}>{d.name}</span>
                          )}
                        </td>
                        <td>
                          <span className={d.closed && !d.won ? `${delivery.stage} ${delivery.stageDone}` : delivery.stage}>{d.stageLabel}</span>
                        </td>
                        <td>{d.kind === "onboarding" ? (d.deliveryOwner ?? <span className="muted">No delivery owner</span>) : (d.owner ?? "")}</td>
                        <td>{keyDate(d)}</td>
                        <td style={{ textAlign: "right" }}>{d.acv === null ? "" : money(d.acv)}</td>
                        <td style={{ textAlign: "right" }}>
                          <a href={hubspotDealUrl(d.id)} target="_blank" rel="noreferrer" className="btn-link">
                            Open in HubSpot
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <p className="notice">No deals are linked to this company in HubSpot, so there&apos;s no history to show. Link its deals to the company in HubSpot.</p>
        )}

        {contacts.length > 0 && (
          <div className="small">
            <span className="muted">{plural(contacts.length, "contact")}: </span>
            {contacts
              .slice(0, 8)
              .map((c) => (c.jobTitle ? `${c.name} (${c.jobTitle})` : c.name))
              .join(", ")}
            {contacts.length > 8 ? `, and ${contacts.length - 8} more` : ""}
          </div>
        )}
      </section>
      {deals.length > 0 && <Timeline items={page.timeline} />}
      {page.timelineCapped && <p className="muted small">Showing the latest 200 activities for each deal.</p>}
      {page.dealsCapped && <p className="muted small">The timeline covers the 10 newest deals.</p>}
      <p className="muted small">From the dashboard&apos;s copy of HubSpot, refreshed every 15 minutes. Includes everything logged on this company&apos;s deals in Sales, Onboarding and Customer success, their contacts and the company. All times Pacific.</p>
    </>
  );
}

async function Content({ searchParams }: { searchParams: Search }) {
  const { company } = await searchParams;
  const id = Number(company);
  if (company && Number.isSafeInteger(id)) {
    return (
      <>
        <Link href="/customers" className="back-link">
          ← Back to customers
        </Link>
        <Suspense key={company} fallback={<Loading label="Loading the customer" lines={6} />}>
          <CustomerView id={id} />
        </Suspense>
      </>
    );
  }
  return (
    <Suspense fallback={<Loading label="Loading customers" lines={8} />}>
      <AllCustomers />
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
