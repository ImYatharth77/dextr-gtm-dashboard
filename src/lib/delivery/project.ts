import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { activityItems, stageItems, TIMELINE_LIMIT, type ActivityRow, type TimelineItem } from "@/lib/activity/account";
import { activityCounts, contactFacts, contractLabel, productList, propertyFacts, type ActivityCounts, type ContactFacts, type PropertyFacts, type Purchase } from "@/lib/account/details";
import { must, readStages } from "@/lib/data/base";
import { loadOwnerDirectory } from "@/lib/owners";
import type { Project } from "./build";
import { loadDelivery } from "./load";

export type ProjectPage = {
  project: Project;
  company: { id: number; name: string | null; city: string | null; state: string | null; domain: string | null } | null;
  contacts: ContactFacts[];
  /** The property and what they bought, for the account section. */
  property: PropertyFacts | null;
  purchase: Purchase | null;
  counts: ActivityCounts;
  links: string | null;
  /** The onboarding deal's history and the sales deal's, newest first. */
  timeline: TimelineItem[];
  timelineCapped: boolean;
};

type HistRow = { stage_id: string; entered_at: string; updated_by_user_id: number | null };

/** One project with everything logged on it and on the sales deal it came from. */
export async function loadProject(db: SupabaseClient, id: number, now: Date = new Date()): Promise<ProjectPage | null> {
  const { projects } = await loadDelivery(now);
  const project = projects.find((p) => p.id === id);
  if (!project) return null;
  const saleId = project.salesDeal?.id ?? null;

  const [dealRes, acts, saleActs, histRes, saleHistRes, linksRes, stages, directory] = await Promise.all([
    db.from("hubspot_deals").select("links, dextr_products, contract_duration").eq("id", id).maybeSingle(),
    db.rpc("deal_activities", { p_deal_id: id, p_limit: TIMELINE_LIMIT }),
    saleId ? db.rpc("deal_activities", { p_deal_id: saleId, p_limit: TIMELINE_LIMIT }) : Promise.resolve({ data: [], error: null }),
    db.from("hubspot_deal_stage_history").select("stage_id, entered_at, updated_by_user_id").eq("deal_id", id).order("entered_at"),
    saleId ? db.from("hubspot_deal_stage_history").select("stage_id, entered_at, updated_by_user_id").eq("deal_id", saleId).order("entered_at") : Promise.resolve({ data: [], error: null }),
    db.from("hubspot_associations").select("to_type, to_id").eq("from_type", "deal").eq("from_id", id),
    readStages(),
    loadOwnerDirectory(),
  ]);
  const deal = must(dealRes, "the deal") as { links: string | null; dextr_products: string | null; contract_duration: string | null } | null;
  const mine = must(acts, "activity") as ActivityRow[];
  const theirs = must(saleActs as { data: ActivityRow[] | null; error: { message: string } | null }, "the sales deal's activity");
  const links = must(linksRes, "the deal's links") as { to_type: string; to_id: number }[];

  const contactIds = links.filter((l) => l.to_type === "contact").map((l) => l.to_id);
  const companyId = links.find((l) => l.to_type === "company")?.to_id;
  type ContactRow = { first_name: string | null; last_name: string | null; email: string | null; job_title: string | null; phone: string | null; mobile_phone: string | null };
  type CompanyRow = NonNullable<ProjectPage["company"]> & { phone: string | null; pms: string | null; property_type: string | null; rooms: number | null };
  type SaleRow = { amount: number | null; dextr_products: string | null; contract_duration: string | null; closed_by_id: number | null };
  const [contactsRes, companyRes, saleRes] = await Promise.all([
    contactIds.length ? db.from("hubspot_contacts").select("first_name, last_name, email, job_title, phone, mobile_phone").in("id", contactIds.slice(0, 50)).eq("archived", false) : Promise.resolve({ data: [], error: null }),
    companyId ? db.from("hubspot_companies").select("id, name, city, state, domain, phone, pms, property_type, rooms").eq("id", companyId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    saleId ? db.from("hubspot_deals").select("amount, dextr_products, contract_duration, closed_by_id").eq("id", saleId).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  const contacts = must(contactsRes as { data: ContactRow[] | null; error: { message: string } | null }, "contacts");
  const company = must(companyRes as { data: CompanyRow | null; error: { message: string } | null }, "the company");
  const sale = must(saleRes as { data: SaleRow | null; error: { message: string } | null }, "the sales deal");

  const nameByOwner = new Map([...directory.values()].map((o) => [o.id, o.name]));
  const nameByUser = new Map([...directory.values()].filter((o) => o.userId).map((o) => [o.userId!, o.name]));
  const labelOf = new Map(stages.map((s) => [s.id, s.label]));
  const label = (sid: string) => labelOf.get(sid) ?? sid;

  // Activity on the shared company and contacts shows up for both deals: keep one of each.
  const seen = new Set<string>();
  const activity = activityItems([...mine, ...theirs], nameByOwner).filter((a) => !seen.has(a.key) && seen.add(a.key));
  const timeline = [
    ...activity,
    // Both deals' stage changes, each saying which deal moved (both pipelines have a "Closed Lost").
    ...stageItems(must(histRes, "stage history") as HistRow[], label, nameByUser).map((s) => ({ ...s, dealLabel: "onboarding deal" })),
    ...stageItems(must(saleHistRes as { data: HistRow[] | null; error: { message: string } | null }, "the sales deal's stage history"), label, nameByUser).map((s) => ({ ...s, key: `sale:${s.key}`, dealLabel: "sales deal" })),
  ].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));

  return {
    project,
    company: company ? { id: company.id, name: company.name, city: company.city, state: company.state, domain: company.domain } : null,
    contacts: contacts.map(contactFacts),
    property: company ? propertyFacts(company) : null,
    // What they bought is on the won sales deal; the onboarding deal's own products fill in where it has none.
    purchase: project.salesDeal
      ? {
          products: productList(sale?.dextr_products ?? deal?.dextr_products ?? null),
          monthly: sale?.amount ?? null,
          contract: contractLabel(sale?.contract_duration ?? deal?.contract_duration ?? null),
          soldBy: project.salesDeal.owner,
          closedBy: sale?.closed_by_id != null ? (nameByOwner.get(sale.closed_by_id) ?? `Owner ${sale.closed_by_id}`) : null,
          wonAt: project.salesDeal.wonAt,
        }
      : null,
    counts: activityCounts(timeline),
    links: deal?.links ?? null,
    timeline,
    timelineCapped: mine.length >= TIMELINE_LIMIT || theirs.length >= TIMELINE_LIMIT,
  };
}
