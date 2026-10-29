import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DealKind } from "@/lib/account/lifecycle";
import { sectionsFor } from "@/lib/access";
import { requireSection } from "@/lib/auth";
import { CS_PIPELINE, must, ONBOARDING_PIPELINE, SALES_PIPELINE } from "@/lib/data/base";
import { buildResults, likePattern, type AccountResult, type DealResult, type SearchCompany } from "./build";

const KIND_OF: Record<string, DealKind> = { [SALES_PIPELINE]: "sales", [ONBOARDING_PIPELINE]: "onboarding", [CS_PIPELINE]: "cs" };
const COMPANY_COLUMNS = "id, name, domain, city, state";

export type SearchResults = { accounts: AccountResult[]; deals: DealResult[] } | null;

/** Accounts and deals matching q that this person may see, or null when q is too short. */
export async function searchAccounts(db: SupabaseClient, q: string): Promise<SearchResults> {
  const profile = await requireSection("sales", "delivery", "customers");
  const pattern = likePattern(q);
  if (!pattern) return null;
  const sections = sectionsFor(profile);
  const kinds: DealKind[] = [...(sections.includes("sales") ? ["sales" as const] : []), ...(sections.includes("delivery") ? ["onboarding" as const] : []), ...(sections.includes("customers") ? ["cs" as const] : [])];

  // Each match on its own query: no user text inside a PostgREST "or" filter.
  const [byName, byDomain, deals, contactsByFirst, contactsByLast, contactsByEmail] = await Promise.all([
    db.from("hubspot_companies").select(COMPANY_COLUMNS).eq("archived", false).ilike("name", pattern).limit(40),
    db.from("hubspot_companies").select(COMPANY_COLUMNS).eq("archived", false).ilike("domain", pattern).limit(40),
    db.from("hubspot_deals").select("id, name, pipeline_id").eq("archived", false).ilike("name", pattern).limit(60),
    db.from("hubspot_contacts").select("id, first_name, last_name, email").eq("archived", false).ilike("first_name", pattern).limit(30),
    db.from("hubspot_contacts").select("id, first_name, last_name, email").eq("archived", false).ilike("last_name", pattern).limit(30),
    db.from("hubspot_contacts").select("id, first_name, last_name, email").eq("archived", false).ilike("email", pattern).limit(30),
  ]);
  type Contact = { id: number; first_name: string | null; last_name: string | null; email: string | null };
  const companies = new Map<number, SearchCompany>();
  for (const c of [...(must(byName, "companies") as SearchCompany[]), ...(must(byDomain, "companies") as SearchCompany[])]) companies.set(c.id, c);
  const dealRows = (must(deals, "deals") as { id: number; name: string | null; pipeline_id: string | null }[]).filter((d) => d.pipeline_id && KIND_OF[d.pipeline_id]);
  const contacts = new Map<number, Contact>();
  for (const c of [contactsByFirst, contactsByLast, contactsByEmail].flatMap((r) => must(r, "contacts") as Contact[])) contacts.set(c.id, c);

  const [dealLinksRes, contactLinksRes] = await Promise.all([
    dealRows.length ? db.from("hubspot_associations").select("from_id, to_id").eq("from_type", "deal").eq("to_type", "company").in("from_id", dealRows.map((d) => d.id)) : Promise.resolve({ data: [], error: null }),
    contacts.size ? db.from("hubspot_associations").select("from_id, to_id").eq("from_type", "contact").eq("to_type", "company").in("from_id", [...contacts.keys()]) : Promise.resolve({ data: [], error: null }),
  ]);
  const dealLinks = must(dealLinksRes as { data: { from_id: number; to_id: number }[] | null; error: { message: string } | null }, "deal companies");
  const contactLinks = must(contactLinksRes as { data: { from_id: number; to_id: number }[] | null; error: { message: string } | null }, "contact companies");
  const companiesOf = (dealId: number) => dealLinks.filter((l) => l.from_id === dealId).map((l) => l.to_id);

  // Every candidate account, and all the deals on each, to know what it holds.
  const candidateIds = [...new Set([...companies.keys(), ...dealLinks.map((l) => l.to_id), ...contactLinks.map((l) => l.to_id)])].slice(0, 120);
  const [moreRes, onCompaniesRes] = await Promise.all([
    candidateIds.length ? db.from("hubspot_companies").select(COMPANY_COLUMNS).eq("archived", false).in("id", candidateIds) : Promise.resolve({ data: [], error: null }),
    candidateIds.length ? db.from("hubspot_associations").select("from_id, to_id").eq("from_type", "deal").eq("to_type", "company").in("to_id", candidateIds) : Promise.resolve({ data: [], error: null }),
  ]);
  const onCompanies = must(onCompaniesRes as { data: { from_id: number; to_id: number }[] | null; error: { message: string } | null }, "account deals");
  const companyDealIds = [...new Set(onCompanies.map((l) => l.from_id))];
  const companyDealRows = companyDealIds.length
    ? (must(await db.from("hubspot_deals").select("id, name, pipeline_id").eq("archived", false).in("id", companyDealIds), "account deals") as { id: number; name: string | null; pipeline_id: string | null }[])
    : [];

  return buildResults({
    companies: [...companies.values()],
    contactCompanies: contactLinks.map((l) => {
      const c = contacts.get(l.from_id);
      return { companyId: l.to_id, contact: [c?.first_name, c?.last_name].filter(Boolean).join(" ") || c?.email || "a contact" };
    }),
    deals: dealRows.map((d) => ({ id: d.id, name: d.name, kind: KIND_OF[d.pipeline_id!], companyIds: companiesOf(d.id) })),
    companyDeals: companyDealRows
      .filter((d) => d.pipeline_id && KIND_OF[d.pipeline_id])
      .map((d) => ({ id: d.id, name: d.name, kind: KIND_OF[d.pipeline_id!], companyIds: onCompanies.filter((l) => l.from_id === d.id).map((l) => l.to_id) })),
    moreCompanies: must(moreRes as { data: SearchCompany[] | null; error: { message: string } | null }, "companies"),
    kinds,
    admin: profile.role === "admin",
  });
}
