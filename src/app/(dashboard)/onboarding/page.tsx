import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Loading } from "@/components/loading";
import { LinkedText } from "@/components/linked-text";
import { mySections } from "@/lib/auth";
import { WARNING_LABELS } from "@/lib/delivery/build";
import { loadDelivery } from "@/lib/delivery/load";
import { loadProject } from "@/lib/delivery/project";
import { suggestedName } from "@/lib/delivery/onboarding-deal";
import { cachedDealCompanies } from "@/lib/data/cached";
import { loadOwnerDirectory } from "@/lib/owners";
import { money, shortDate } from "@/lib/format";
import { hubspotDealUrl } from "@/lib/hubspot/links";
import { createClient } from "@/lib/supabase/server";
import { Timeline } from "../(gtm)/deals/timeline";
import { AccountDetails } from "../account/account-details";
import { BackLink } from "./back-link";
import { DeliveryScreen } from "./delivery-screen";
import styles from "./delivery.module.css";

export const metadata: Metadata = { title: "Onboarding" };

type Search = Promise<{ project?: string }>;

// Onboarding: every onboarding project on a board, or one project's full
// history (?project=ID).
async function AllProjects() {
  // Per-request data: render at request time, never at build.
  await connection();
  const [{ projects, waiting, stages }, sections, directory, companies, activeRes] = await Promise.all([
    loadDelivery(),
    mySections(),
    loadOwnerDirectory(),
    cachedDealCompanies(),
    (await createClient()).from("hubspot_owners").select("id").eq("active", true),
  ]);
  if (activeRes.error) throw new Error(`Couldn't read HubSpot users: ${activeRes.error.message}`);
  // Who can own an onboarding: active HubSpot users, by name.
  const owners = (activeRes.data ?? [])
    .map((o) => ({ id: o.id as number, name: directory.get(o.id as number)?.name ?? `Owner ${o.id}` }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const companyOf = new Map(companies);
  const names = Object.fromEntries(waiting.map((w) => [w.id, suggestedName(w.name, companyOf.get(w.id) ?? null)]));
  return <DeliveryScreen projects={projects} waiting={waiting} stages={stages} canSeeSales={sections.includes("sales")} owners={owners} suggestedNames={names} />;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const ago = (n: number | null, never: string) => (n === null ? never : n === 0 ? "Today" : `${plural(n, "day")} ago`);

async function ProjectView({ id }: { id: number }) {
  const [page, sections] = await Promise.all([loadProject(await createClient(), id), mySections()]);
  if (!page) {
    return (
      <p className="notice">
        That project isn&apos;t in the dashboard. It may have been deleted, merged or moved out of the Onboarding Pipeline in HubSpot. <Link href="/onboarding">See all projects</Link>
      </p>
    );
  }
  const { project: p, company, contacts } = page;
  const place = [company?.city, company?.state].filter(Boolean).join(", ");
  const subtitle = [
    company?.name && company.name !== p.name ? company.name : null,
    place || null,
    contacts[0] ? `Main contact ${contacts[0].name}${contacts[0].jobTitle ? `, ${contacts[0].jobTitle}` : ""}` : "No contact linked to this deal in HubSpot",
    contacts.length > 1 ? `${contacts.length} contacts` : null,
  ].filter(Boolean);
  const target = p.targetDate ? `${shortDate(p.targetDate)}${p.done || p.daysToTarget === null ? "" : p.daysToTarget < 0 ? `, ${plural(-p.daysToTarget, "day")} late` : p.daysToTarget === 0 ? ", today" : `, in ${plural(p.daysToTarget, "day")}`}` : null;

  return (
    <>
      <section className="section" style={{ gap: 16 }}>
        <div>
          <h1>{p.name}</h1>
          <div className="muted">{subtitle.join(". ")}</div>
          {p.warnings.length > 0 && <div className="warn small" style={{ marginTop: 4 }}>{p.warnings.map((w) => WARNING_LABELS[w]).join(", ")}</div>}
        </div>
        <div className="stat-row">
          <div className="stat">
            <div className="stat-label">Stage</div>
            <div className="stat-value">{p.stageLabel}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Delivery owner</div>
            <div className={p.deliveryOwner ? "stat-value" : "stat-value warn"}>{p.deliveryOwner ?? "Not set"}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Days in stage</div>
            <div className="stat-value">{p.daysInStage ?? "–"}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Since won</div>
            <div className="stat-value">{p.daysSinceWon === null ? "–" : plural(p.daysSinceWon, "day")}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Last touch</div>
            <div className={p.warnings.includes("quiet") ? "stat-value warn" : "stat-value"}>{ago(p.daysSinceTouch, "Never")}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Target date</div>
            <div className={p.warnings.includes("past_target") ? "stat-value warn" : target ? "stat-value" : "stat-value muted"}>{target ?? "Not set"}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Health</div>
            <div className={p.health ? "stat-value" : "stat-value muted"}>{p.health ?? "Not set"}</div>
          </div>
          <div className="stat">
            <div className="stat-label">ACV</div>
            <div className="stat-value">{p.acv === null ? <span className="muted">No amount</span> : money(p.acv)}</div>
          </div>
        </div>
        {p.latestUpdate && (
          <div className="section" style={{ gap: 6 }}>
            <h2>Latest update</h2>
            <p className={styles.update}>
              <LinkedText text={p.latestUpdate} />
            </p>
          </div>
        )}
        <div className={styles.related}>
          {p.salesDeal ? (
            <span>
              {/* The sales deal's page is in Sales; without it, the name alone. */}
              Sales deal: {sections.includes("sales") ? <Link href={`/deals?deal=${p.salesDeal.id}`}>{p.salesDeal.name}</Link> : p.salesDeal.name}
              {p.salesDeal.owner ? `, sold by ${p.salesDeal.owner}` : ""}
              {p.salesDeal.wonAt ? `, won ${shortDate(p.salesDeal.wonAt)}` : ""}
            </span>
          ) : (
            <span className="warn">Not linked to a sales deal. Link it to the won deal in HubSpot.</span>
          )}
          {p.startDate && <span>Started {shortDate(p.startDate)}</span>}
          {p.completedDate && <span>Completed {shortDate(p.completedDate)}</span>}
          {company && <Link href={`/account?company=${company.id}`}>Account page</Link>}
          <a href={hubspotDealUrl(p.id)} target="_blank" rel="noreferrer">
            Open in HubSpot
          </a>
        </div>
        {page.links && (
          <div className="small" style={{ overflowWrap: "anywhere" }}>
            <span className="muted">Links: </span>
            <LinkedText text={page.links} />
          </div>
        )}
      </section>
      <AccountDetails property={page.property} purchase={page.purchase} contacts={page.contacts} counts={page.counts} />
      <Timeline items={page.timeline} />
      {page.timelineCapped && <p className="muted small">Showing the latest 200 activities for each deal.</p>}
      <p className="muted small">
        From the dashboard&apos;s copy of HubSpot, refreshed every 15 minutes. Includes everything logged on this onboarding deal, the sales deal it came from, their contacts and their company, All times Pacific.
      </p>
    </>
  );
}

async function Content({ searchParams }: { searchParams: Search }) {
  const { project } = await searchParams;
  const id = Number(project);
  if (project && Number.isSafeInteger(id)) {
    return (
      <>
        <BackLink />
        <Suspense key={project} fallback={<Loading label="Loading the project" lines={6} />}>
          <ProjectView id={id} />
        </Suspense>
      </>
    );
  }
  return (
    <Suspense fallback={<Loading label="Loading onboarding" lines={8} />}>
      <AllProjects />
    </Suspense>
  );
}

export default function DeliveryPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Loading label="Loading onboarding" lines={6} />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}
