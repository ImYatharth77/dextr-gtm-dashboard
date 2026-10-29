import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { activityItems, stageItems, TIMELINE_LIMIT, type ActivityRow, type TimelineItem } from "@/lib/activity/account";
import { must, readStages } from "@/lib/data/base";
import { loadOwnerDirectory } from "@/lib/owners";
import type { Project } from "./build";
import { loadDelivery } from "./load";

export type ProjectPage = {
  project: Project;
  company: { id: number; name: string | null; city: string | null; state: string | null; domain: string | null } | null;
  contacts: { name: string; jobTitle: string | null; email: string | null }[];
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
    db.from("hubspot_deals").select("links").eq("id", id).maybeSingle(),
    db.rpc("deal_activities", { p_deal_id: id, p_limit: TIMELINE_LIMIT }),
    saleId ? db.rpc("deal_activities", { p_deal_id: saleId, p_limit: TIMELINE_LIMIT }) : Promise.resolve({ data: [], error: null }),
    db.from("hubspot_deal_stage_history").select("stage_id, entered_at, updated_by_user_id").eq("deal_id", id).order("entered_at"),
    saleId ? db.from("hubspot_deal_stage_history").select("stage_id, entered_at, updated_by_user_id").eq("deal_id", saleId).order("entered_at") : Promise.resolve({ data: [], error: null }),
    db.from("hubspot_associations").select("to_type, to_id").eq("from_type", "deal").eq("from_id", id),
    readStages(),
    loadOwnerDirectory(),
  ]);
  const deal = must(dealRes, "the deal") as { links: string | null } | null;
  const mine = must(acts, "activity") as ActivityRow[];
  const theirs = must(saleActs as { data: ActivityRow[] | null; error: { message: string } | null }, "the sales deal's activity");
  const links = must(linksRes, "the deal's links") as { to_type: string; to_id: number }[];

  const contactIds = links.filter((l) => l.to_type === "contact").map((l) => l.to_id);
  const companyId = links.find((l) => l.to_type === "company")?.to_id;
  const [contactsRes, companyRes] = await Promise.all([
    contactIds.length ? db.from("hubspot_contacts").select("first_name, last_name, email, job_title").in("id", contactIds.slice(0, 50)).eq("archived", false) : Promise.resolve({ data: [], error: null }),
    companyId ? db.from("hubspot_companies").select("id, name, city, state, domain").eq("id", companyId).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  const contacts = must(contactsRes as { data: { first_name: string | null; last_name: string | null; email: string | null; job_title: string | null }[] | null; error: { message: string } | null }, "contacts");
  const company = must(companyRes as { data: ProjectPage["company"]; error: { message: string } | null }, "the company");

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
    company,
    contacts: contacts.map((c) => ({ name: [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || "Unnamed contact", jobTitle: c.job_title, email: c.email })),
    links: deal?.links ?? null,
    timeline,
    timelineCapped: mine.length >= TIMELINE_LIMIT || theirs.length >= TIMELINE_LIMIT,
  };
}
