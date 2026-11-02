import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { activityItems, stageItems, TIMELINE_LIMIT, type ActivityRow, type TimelineItem } from "@/lib/activity/account";
import { sectionsFor, type Section } from "@/lib/access";
import { requireSection } from "@/lib/auth";
import { CS_PIPELINE, must, ONBOARDING_PIPELINE, readStages, SALES_PIPELINE } from "@/lib/data/base";
import { loadOwnerDirectory } from "@/lib/owners";
import type { Customer } from "@/lib/customers/build";
import { loadCustomers } from "@/lib/customers/load";
import { currentStatus, lifecycleDeals, mergeTimeline, type DealKind, type LifecycleDeal } from "./lifecycle";

/** The most deals one page reads activity for, newest first. */
const DEAL_LIMIT = 10;
const PIPELINES: Record<string, DealKind> = { [SALES_PIPELINE]: "sales", [ONBOARDING_PIPELINE]: "onboarding", [CS_PIPELINE]: "cs" };
/** The section that sees each kind of deal. Admins see them all. */
const KIND_SECTION: Record<DealKind, Section> = { sales: "sales", onboarding: "delivery", cs: "customers" };

export type AccountPage = {
  company: { id: number; name: string; city: string | null; state: string | null; domain: string | null };
  contacts: { name: string; jobTitle: string | null; email: string | null }[];
  deals: LifecycleDeal[];
  status: ReturnType<typeof currentStatus>;
  /** The company's CS deals as on Customer Success, with their asks and warnings (empty without that section). */
  cs: Customer[];
  timeline: TimelineItem[];
  timelineCapped: boolean;
  /** More deals than the timeline reads. */
  dealsCapped: boolean;
};

type HistRow = { deal_id: number; stage_id: string; entered_at: string; updated_by_user_id: number | null };

/**
 * One company with its deals and everything logged on them, or null if it
 * isn't in the dashboard. Only the deals in this person's sections count:
 * GTM sees sales deals, Onboarding onboarding deals, Customer Success CS
 * deals, and admins all of them, with one timeline covering what they see.
 */
export async function loadAccountPage(db: SupabaseClient, companyId: number, now: Date = new Date()): Promise<AccountPage | null> {
  const sections = sectionsFor(await requireSection("sales", "delivery", "customers"));
  const sees = (kind: DealKind) => sections.includes(KIND_SECTION[kind]);
  const [companyRes, dealLinksRes, contactLinksRes] = await Promise.all([
    db.from("hubspot_companies").select("id, name, city, state, domain").eq("id", companyId).eq("archived", false).maybeSingle(),
    db.from("hubspot_associations").select("from_id").eq("from_type", "deal").eq("to_type", "company").eq("to_id", companyId),
    db.from("hubspot_associations").select("from_id").eq("from_type", "contact").eq("to_type", "company").eq("to_id", companyId),
  ]);
  const company = must(companyRes, "the company") as { id: number; name: string | null; city: string | null; state: string | null; domain: string | null } | null;
  if (!company) return null;
  const dealIds = [...new Set((must(dealLinksRes, "the company's deals") as { from_id: number }[]).map((l) => l.from_id))];
  const contactIds = [...new Set((must(contactLinksRes, "the company's contacts") as { from_id: number }[]).map((l) => l.from_id))];

  const [dealsRes, histRes, contactsRes, stages, directory, cs] = await Promise.all([
    dealIds.length
      ? db.from("hubspot_deals").select("id, name, pipeline_id, stage_id, owner_id, delivery_owner_id, closed_by_id, amount, created_at, target_date, cs_live_since").in("id", dealIds).eq("archived", false)
      : Promise.resolve({ data: [], error: null }),
    dealIds.length ? db.from("hubspot_deal_stage_history").select("deal_id, stage_id, entered_at, updated_by_user_id").in("deal_id", dealIds).order("entered_at") : Promise.resolve({ data: [], error: null }),
    contactIds.length ? db.from("hubspot_contacts").select("first_name, last_name, email, job_title").in("id", contactIds.slice(0, 50)).eq("archived", false) : Promise.resolve({ data: [], error: null }),
    readStages(),
    loadOwnerDirectory(),
    sections.includes("customers") ? loadCustomers(now) : Promise.resolve(null),
  ]);
  type Row = { id: number; name: string | null; pipeline_id: string | null; stage_id: string | null; owner_id: number | null; delivery_owner_id: number | null; closed_by_id: number | null; amount: number | null; created_at: string | null; target_date: string | null; cs_live_since: string | null };
  const rows = must(dealsRes as { data: Row[] | null; error: { message: string } | null }, "the deals");
  const hist = must(histRes as { data: HistRow[] | null; error: { message: string } | null }, "stage history");
  const contacts = must(contactsRes as { data: { first_name: string | null; last_name: string | null; email: string | null; job_title: string | null }[] | null; error: { message: string } | null }, "contacts");

  const nameByOwner = new Map([...directory.values()].map((o) => [o.id, o.name]));
  const nameByUser = new Map([...directory.values()].filter((o) => o.userId).map((o) => [o.userId!, o.name]));
  const deals = lifecycleDeals(
    rows.map((r) => ({ id: r.id, name: r.name, pipelineId: r.pipeline_id, stageId: r.stage_id, ownerId: r.owner_id, deliveryOwnerId: r.delivery_owner_id, closedById: r.closed_by_id, amount: r.amount, createdAt: r.created_at, targetDate: r.target_date, liveSince: r.cs_live_since })),
    PIPELINES,
    stages,
    hist,
    nameByOwner,
  ).filter((d) => sees(d.kind));

  // Activity for the newest deals; each deal's also covers the company and its contacts.
  const read = [...deals].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "")).slice(0, DEAL_LIMIT);
  const acts = await Promise.all(read.map((d) => db.rpc("deal_activities", { p_deal_id: d.id, p_limit: TIMELINE_LIMIT })));
  const labelOf = new Map(stages.map((s) => [s.id, s.label]));
  const label = (sid: string) => labelOf.get(sid) ?? sid;
  const activity = acts.map((res) => must(res, "activity") as ActivityRow[]);
  const timeline = mergeTimeline(
    read.map((d, i) => ({
      deal: d,
      activity: activityItems(activity[i], nameByOwner),
      stages: stageItems(
        hist.filter((h) => h.deal_id === d.id),
        label,
        nameByUser,
      ),
    })),
  );

  return {
    company: { id: company.id, name: company.name ?? `Company ${company.id}`, city: company.city, state: company.state, domain: company.domain },
    // Contacts only alongside deals this person can see.
    contacts: (deals.length ? contacts : []).map((c) => ({ name: [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || "Unnamed contact", jobTitle: c.job_title, email: c.email })).sort((a, b) => a.name.localeCompare(b.name)),
    deals,
    status: currentStatus(deals),
    cs: (cs?.customers ?? []).filter((c) => deals.some((d) => d.id === c.id)),
    timeline,
    timelineCapped: activity.some((a) => a.length >= TIMELINE_LIMIT),
    dealsCapped: deals.length > DEAL_LIMIT,
  };
}
