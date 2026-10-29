// Search results from already-found matches. Pure, so the access rules are
// unit-tested (build.test.ts); lib/search/load.ts does the finding.
//
// Results are accounts (companies, opening the account page) and deals with
// no company (opening their own page). People only find what their sections
// cover: an account needs at least one deal they can see, unless they're an
// admin; a deal must be in a pipeline they can see.

import type { DealKind } from "@/lib/account/lifecycle";

export type SearchDeal = { id: number; name: string | null; kind: DealKind; companyIds: number[] };
export type SearchCompany = { id: number; name: string | null; domain: string | null; city: string | null; state: string | null };

export type AccountResult = SearchCompany & { name: string; deals: { kind: DealKind; count: number }[]; why: string | null };
export type DealResult = { id: number; name: string; kind: DealKind };

export type SearchInput = {
  /** Companies whose name or domain matched. */
  companies: SearchCompany[];
  /** Companies of contacts whose name or email matched, with the contact's name. */
  contactCompanies: { companyId: number; contact: string }[];
  /** Deals whose name matched, in any pipeline. */
  deals: SearchDeal[];
  /** Every deal on the candidate companies, to know what each account holds. */
  companyDeals: SearchDeal[];
  /** Details for companies found only through a contact or a deal. */
  moreCompanies: SearchCompany[];
  /** The kinds of deal this person sees; admins see everything. */
  kinds: DealKind[];
  admin: boolean;
};

export const RESULT_LIMIT = 25;
const KIND_ORDER: DealKind[] = ["sales", "onboarding", "cs"];

export function buildResults(input: SearchInput): { accounts: AccountResult[]; deals: DealResult[] } {
  const sees = (k: DealKind) => input.admin || input.kinds.includes(k);
  const byId = new Map([...input.moreCompanies, ...input.companies].map((c) => [c.id, c]));

  // Why each account came up, when it wasn't its own name.
  const why = new Map<number, string | null>();
  for (const c of input.companies) why.set(c.id, null);
  for (const d of input.deals) for (const id of d.companyIds) if (!why.has(id) && sees(d.kind)) why.set(id, `Deal: ${d.name ?? `Deal ${d.id}`}`);
  for (const c of input.contactCompanies) if (!why.has(c.companyId)) why.set(c.companyId, `Contact: ${c.contact}`);

  const accounts: AccountResult[] = [];
  for (const [id, reason] of why) {
    const company = byId.get(id);
    if (!company) continue;
    const visible = input.companyDeals.filter((d) => d.companyIds.includes(id) && sees(d.kind));
    if (!input.admin && !visible.length) continue; // nothing on it in their sections
    accounts.push({
      ...company,
      name: company.name ?? company.domain ?? `Company ${id}`,
      deals: KIND_ORDER.map((kind) => ({ kind, count: visible.filter((d) => d.kind === kind).length })).filter((x) => x.count),
      why: reason,
    });
  }

  const deals: DealResult[] = input.deals.filter((d) => !d.companyIds.length && sees(d.kind)).map((d) => ({ id: d.id, name: d.name ?? `Deal ${d.id}`, kind: d.kind }));

  // Accounts with deals first (the rest are companies nobody has worked yet), then own-name matches, then by name.
  accounts.sort((a, b) => Number(!a.deals.length) - Number(!b.deals.length) || Number(a.why !== null) - Number(b.why !== null) || a.name.localeCompare(b.name));
  return { accounts: accounts.slice(0, RESULT_LIMIT), deals: deals.slice(0, RESULT_LIMIT) };
}

/** A search term safe inside a Postgres ILIKE pattern, or null if too short. */
export function likePattern(q: string): string | null {
  const t = q.trim().slice(0, 80);
  if (t.length < 2) return null;
  return `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
