import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { activityCounts, contactFacts, contractLabel, productList, propertyFacts, type ActivityCounts, type ContactFacts, type PropertyFacts, type Purchase } from "@/lib/account/details";
import { activityItems, stageItems, TIMELINE_LIMIT, type ActivityRow, type TimelineItem } from "@/lib/activity/account";
import { must, readStages, SALES_PIPELINE } from "@/lib/data/base";
import { loadOwnerDirectory } from "@/lib/owners";
import type { Customer } from "./build";
import type { Checklist } from "./checklist";
import { toTickets, type CustomerTicket, type TicketRow, type TicketStageRow } from "./tickets";
import { loadCustomers } from "./load";

// One customer's page (/customers?customer=ID): the CS deal with its
// checklists, and the whole account behind it, from the CS deal, the
// onboarding deal it came from and the won sales deal before that. Most CS
// deals have no company in HubSpot yet, so this page works from the deals
// themselves rather than needing an account page.

export type CustomerPage = {
  customer: Customer;
  checklist: Checklist | null;
  /** The CS deal's Amount: the monthly fee, kept current by Customer Success. */
  mrr: number | null;
  salesDeal: { id: number; name: string } | null;
  company: { id: number; name: string | null } | null;
  property: PropertyFacts | null;
  purchase: Purchase;
  contacts: ContactFacts[];
  /** The HubSpot tickets on the CS deal: open ones first. */
  tickets: CustomerTicket[];
  counts: ActivityCounts;
  /** Every deal's activity and stage changes, newest first. */
  timeline: TimelineItem[];
  timelineCapped: boolean;
};

type Link = { from_id: number; to_type: string; to_id: number };
type HistRow = { deal_id: number; stage_id: string; entered_at: string; updated_by_user_id: number | null };
type DealRow = { id: number; name: string | null; pipeline_id: string | null; stage_id: string | null; owner_id: number | null; amount: number | null; dextr_products: string | null; contract_duration: string | null; closed_by_id: number | null };
type ContactRow = { first_name: string | null; last_name: string | null; email: string | null; job_title: string | null; phone: string | null; mobile_phone: string | null };
type CompanyRow = { id: number; name: string | null; city: string | null; state: string | null; domain: string | null; phone: string | null; pms: string | null; property_type: string | null; rooms: number | null };

const DEAL_COLUMNS = "id, name, pipeline_id, stage_id, owner_id, amount, dextr_products, contract_duration, closed_by_id";
const empty = { data: [], error: null };

export async function loadCustomerPage(db: SupabaseClient, id: number, now: Date = new Date()): Promise<CustomerPage | null> {
  const { customers, checklists } = await loadCustomers(now);
  const customer = customers.find((c) => c.id === id);
  if (!customer) return null;
  const onboardingId = customer.onboardingDeal?.id ?? null;
  const firstIds = [id, ...(onboardingId ? [onboardingId] : [])];

  // The CS and onboarding deals' links find the won sales deal, the company and the contacts.
  const firstLinks = must(await db.from("hubspot_associations").select("from_id, to_type, to_id").eq("from_type", "deal").in("from_id", firstIds), "the deals' links") as Link[];
  const linkedDeals = [...new Set(firstLinks.filter((l) => l.to_type === "deal").map((l) => l.to_id))].filter((d) => !firstIds.includes(d));
  const candidates = linkedDeals.length ? (must(await db.from("hubspot_deals").select(DEAL_COLUMNS).in("id", linkedDeals).eq("archived", false), "linked deals") as DealRow[]) : [];
  const sale = candidates.find((d) => d.pipeline_id === SALES_PIPELINE && d.stage_id === "closedwon") ?? null;
  const dealIds = [...firstIds, ...(sale ? [sale.id] : [])];
  const links = sale ? [...firstLinks, ...(must(await db.from("hubspot_associations").select("from_id, to_type, to_id").eq("from_type", "deal").eq("from_id", sale.id), "the sales deal's links") as Link[])] : firstLinks;

  // The CS deal's own company and contacts first, then the earlier deals'.
  const linked = (type: string) => [...new Set(dealIds.flatMap((d) => links.filter((l) => l.from_id === d && l.to_type === type).map((l) => l.to_id)))];
  const companyId = linked("company")[0] ?? null;
  // Contacts are often linked to the company and not the deal: add the company's.
  const companyContacts = companyId ? (must(await db.from("hubspot_associations").select("from_id").eq("from_type", "contact").eq("to_type", "company").eq("to_id", companyId), "the company's contacts") as { from_id: number }[]) : [];
  const contactIds = [...new Set([...linked("contact"), ...companyContacts.map((l) => l.from_id)])].slice(0, 50);

  // Tickets added on the CS deal's Tickets card in HubSpot.
  const ticketLinks = must(await db.from("hubspot_associations").select("from_id").eq("from_type", "ticket").eq("to_type", "deal").eq("to_id", id), "the deal's tickets") as { from_id: number }[];
  const ticketIds = ticketLinks.map((l) => l.from_id);

  const [csRes, contactsRes, companyRes, histRes, stages, directory, ticketsRes, ticketStagesRes, ...activityRes] = await Promise.all([
    db.from("hubspot_deals").select(DEAL_COLUMNS).eq("id", id).maybeSingle(),
    contactIds.length ? db.from("hubspot_contacts").select("first_name, last_name, email, job_title, phone, mobile_phone").in("id", contactIds).eq("archived", false) : Promise.resolve(empty),
    companyId ? db.from("hubspot_companies").select("id, name, city, state, domain, phone, pms, property_type, rooms").eq("id", companyId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    db.from("hubspot_deal_stage_history").select("deal_id, stage_id, entered_at, updated_by_user_id").in("deal_id", dealIds).order("entered_at"),
    readStages(),
    loadOwnerDirectory(),
    ticketIds.length
      ? db.from("hubspot_tickets").select("id, subject, content, pipeline_id, stage_id, priority, owner_id, created_at, closed_at").in("id", ticketIds).eq("archived", false)
      : Promise.resolve(empty),
    ticketIds.length ? db.from("hubspot_ticket_stages").select("id, pipeline_id, label, display_order, is_closed") : Promise.resolve(empty),
    ...dealIds.map((d) => db.rpc("deal_activities", { p_deal_id: d, p_limit: TIMELINE_LIMIT })),
  ]);
  const cs = must(csRes, "the CS deal") as DealRow | null;
  const contacts = must(contactsRes as { data: ContactRow[] | null; error: { message: string } | null }, "contacts");
  const company = must(companyRes as { data: CompanyRow | null; error: { message: string } | null }, "the company");
  const hist = must(histRes, "stage history") as HistRow[];
  const activities = activityRes.map((r) => must(r as { data: ActivityRow[] | null; error: { message: string } | null }, "activity"));

  const nameByOwner = new Map([...directory.values()].map((o) => [o.id, o.name]));
  const nameByUser = new Map([...directory.values()].filter((o) => o.userId).map((o) => [o.userId!, o.name]));
  const labelOf = new Map(stages.map((s) => [s.id, s.label]));
  const label = (sid: string) => labelOf.get(sid) ?? sid;
  const dealLabel = (d: number) => (d === id ? "CS deal" : d === onboardingId ? "onboarding deal" : "sales deal");

  // Activity on a shared company or contact shows up for every deal: keep one of each.
  const seen = new Set<string>();
  const timeline = [
    ...activityItems(activities.flat(), nameByOwner).filter((a) => !seen.has(a.key) && seen.add(a.key)),
    ...dealIds.flatMap((d) =>
      stageItems(
        hist.filter((h) => h.deal_id === d),
        label,
        nameByUser,
      ).map((s) => ({ ...s, key: `${d}:${s.key}`, dealLabel: dealLabel(d) })),
    ),
  ].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));

  const wonAt = sale ? (hist.filter((h) => h.deal_id === sale.id && h.stage_id === "closedwon").at(-1)?.entered_at ?? null) : null;
  const owner = (oid: number | null) => (oid !== null ? (nameByOwner.get(oid) ?? `Owner ${oid}`) : null);

  return {
    customer,
    checklist: checklists[id] ?? null,
    mrr: cs?.amount ?? null,
    salesDeal: sale ? { id: sale.id, name: sale.name ?? `Deal ${sale.id}` } : null,
    company: company ? { id: company.id, name: company.name } : null,
    property: company ? propertyFacts(company) : null,
    // The CS deal keeps the current products and fee (an upsell changes them); the won sales deal fills in the rest.
    purchase: {
      products: productList(cs?.dextr_products ?? sale?.dextr_products ?? null),
      monthly: cs?.amount ?? sale?.amount ?? null,
      contract: contractLabel(cs?.contract_duration ?? sale?.contract_duration ?? null),
      soldBy: owner(sale?.owner_id ?? null),
      closedBy: owner(sale?.closed_by_id ?? null),
      wonAt,
    },
    contacts: contacts.map(contactFacts),
    tickets: toTickets(
      must(ticketsRes as { data: TicketRow[] | null; error: { message: string } | null }, "tickets"),
      must(ticketStagesRes as { data: TicketStageRow[] | null; error: { message: string } | null }, "ticket statuses"),
      (oid) => nameByOwner.get(oid) ?? null,
      now,
    ),
    counts: activityCounts(timeline),
    timeline,
    timelineCapped: activities.some((a) => a.length >= TIMELINE_LIMIT),
  };
}
