import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Loading } from "@/components/loading";
import { KIND_DEAL_LABELS, KIND_LABELS, type DealKind } from "@/lib/account/lifecycle";
import { mySections } from "@/lib/auth";
import { RESULT_LIMIT } from "@/lib/search/build";
import { searchAccounts } from "@/lib/search/load";
import { createClient } from "@/lib/supabase/server";
import type { Section } from "@/lib/access";

export const metadata: Metadata = { title: "Search" };

type Search = Promise<{ q?: string }>;

// Search: accounts by company name or domain, a deal's name or a contact's
// name or email; deals with no company come up on their own. People only
// find what their sections cover (lib/search/build.ts).

/** A deal with no company opens its own page, where this person has one. */
function dealHref(kind: DealKind, id: number, sections: Section[]): string | null {
  if (kind === "sales" && sections.includes("sales")) return `/deals?deal=${id}`;
  if (kind === "onboarding" && sections.includes("delivery")) return `/onboarding?project=${id}`;
  if (kind === "cs" && sections.includes("customers")) return `/customers?customer=${id}`;
  return null;
}

async function Results({ q }: { q: string }) {
  await connection();
  const [results, sections] = await Promise.all([searchAccounts(await createClient(), q), mySections()]);
  if (!results) return <p className="muted">Type at least two letters: a company, a deal, or a contact&apos;s name or email.</p>;
  const { accounts, deals } = results;
  if (!accounts.length && !deals.length) return <p className="muted">Nothing matches &ldquo;{q}&rdquo; in the parts of the dashboard you can see.</p>;
  return (
    <>
      {accounts.length > 0 && (
        <div className="section" style={{ gap: 8 }}>
          <h2>Accounts</h2>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Where</th>
                  <th>Deals</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <Link href={`/account?company=${a.id}`} style={{ fontWeight: 500 }}>
                        {a.name}
                      </Link>
                      {a.why && <div className="muted small">{a.why}</div>}
                    </td>
                    <td className="muted">{[a.city, a.state].filter(Boolean).join(", ") || a.domain || ""}</td>
                    <td>{a.deals.length ? a.deals.map((d) => `${d.count} ${KIND_DEAL_LABELS[d.kind]}${d.count === 1 ? "" : "s"}`).join(", ") : <span className="muted">None</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {accounts.length >= RESULT_LIMIT && <p className="muted small">Showing the first {RESULT_LIMIT}. Type more to narrow it down.</p>}
        </div>
      )}
      {deals.length > 0 && (
        <div className="section" style={{ gap: 8 }}>
          <h2>Deals with no company</h2>
          <p className="muted small">These aren&apos;t linked to a company in HubSpot, so they have no account page. Link them to the company in HubSpot.</p>
          <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 }}>
            {deals.map((d) => {
              const href = dealHref(d.kind, d.id, sections);
              return (
                <li key={d.id}>
                  {href ? <Link href={href}>{d.name}</Link> : d.name} <span className="muted small">({KIND_LABELS[d.kind]})</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}

async function Content({ searchParams }: { searchParams: Search }) {
  const { q = "" } = await searchParams;
  return (
    <section className="section" style={{ gap: 16 }}>
      <h1>Search accounts</h1>
      <form action="/search" role="search" style={{ display: "flex", gap: 8, maxWidth: 560 }}>
        <label htmlFor="search-page-q" className="sr-only">
          Search accounts
        </label>
        <input id="search-page-q" name="q" type="search" defaultValue={q} className="input" placeholder="Company, deal, contact or email" style={{ flex: 1 }} />
        <button type="submit" className="btn btn-primary">
          Search
        </button>
      </form>
      <Suspense key={q} fallback={<Loading label="Searching" lines={4} />}>
        <Results q={q} />
      </Suspense>
    </section>
  );
}

export default function SearchPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Loading label="Loading search" lines={4} />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}
