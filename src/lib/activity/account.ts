import type { SupabaseClient } from "@supabase/supabase-js";
import { HUBSPOT_STAGE_KEYS, LATE_STAGES, STAGE_LABELS, type StageKey } from "@/lib/forecast/engine";
import { requireSection } from "@/lib/auth";
import { must } from "@/lib/data/base";
import { loadOwnerDirectory } from "@/lib/owners";
import { loadRigorSettings } from "@/lib/settings-load";
import { rigorFor, type Flag } from "./rigor";

export type TimelineItem = {
  key: string;
  kind: "call" | "email" | "meeting" | "note" | "task" | "stage";
  at: string;
  who: string | null;
  title: string | null;
  body: string | null;
  direction: string | null;
  status: string | null;
  durationMs: number | null;
  details: Record<string, string | undefined>;
  /** Stage changes: "Demo Scheduled" → "Demo Held". */
  fromStage?: string | null;
  toStage?: string;
  /** Stage changes: which deal moved, when a timeline has two ("sales deal"). Plain "deal" otherwise. */
  dealLabel?: string;
};

export type Account = {
  deal: { id: number; name: string; stage: StageKey; stageLabel: string; amountMonthly: number | null; owner: string; open: boolean; createdAt: string | null };
  company: { id: number; name: string | null; city: string | null; state: string | null; domain: string | null } | null;
  mainContact: { name: string; jobTitle: string | null; email: string | null } | null;
  contactCount: number;
  daysSinceTouch: number | null;
  touchLevel: 0 | 1 | 2 | 3;
  daysInStage: number | null;
  nextStepLabel: string | null;
  flags: Flag[];
  last30: { calls: number; byOutcome: Record<string, number>; emails: number; meetings: number };
  timeline: TimelineItem[];
  /** True when there's more history than the timeline shows. */
  timelineCapped: boolean;
};

export const TIMELINE_LIMIT = 200;

/** A row from the database's deal_activities. */
export type ActivityRow = { type: TimelineItem["kind"]; id: number; occurred_at: string | null; owner_id: number | null; title: string | null; body: string | null; direction: string | null; status: string | null; duration_ms: number | null; details: Record<string, string | undefined> };

/** Calls, emails, meetings, notes and tasks as timeline items. */
export function activityItems(acts: ActivityRow[], nameByOwner: Map<number, string>): TimelineItem[] {
  return acts
    .filter((a) => a.occurred_at)
    .map((a) => ({
      key: `${a.type}:${a.id}`,
      kind: a.type,
      at: a.occurred_at!,
      who: a.owner_id !== null ? (nameByOwner.get(a.owner_id) ?? null) : null,
      title: a.title,
      body: a.body,
      direction: a.direction,
      status: a.status,
      durationMs: a.duration_ms,
      details: a.details ?? {},
    }));
}

/** A deal's stage changes (oldest first in hist) as timeline items, each "from → to". */
export function stageItems(hist: { stage_id: string; entered_at: string; updated_by_user_id: number | null }[], label: (stageId: string) => string, nameByUser: Map<number, string>): TimelineItem[] {
  return hist.map((h, i) => ({
    key: `stage:${h.entered_at}:${h.stage_id}`,
    kind: "stage",
    at: h.entered_at,
    who: h.updated_by_user_id ? (nameByUser.get(h.updated_by_user_id) ?? null) : null,
    title: null,
    body: null,
    direction: null,
    status: null,
    durationMs: null,
    details: {},
    fromStage: i > 0 ? label(hist[i - 1].stage_id) : null,
    toStage: label(h.stage_id),
  }));
}

const DAY_MS = 86_400_000;

export async function loadAccount(db: SupabaseClient, dealId: number, now: Date = new Date()): Promise<Account | null> {
  await requireSection("sales");
  const { data: deal, error } = await db
    .from("hubspot_deals")
    .select("id, name, stage_id, owner_id, amount, created_at, next_step, next_step_date, next_activity_at, next_meeting_at")
    .eq("id", dealId)
    .eq("archived", false)
    .maybeSingle();
  if (error) throw new Error(`Couldn't read the deal: ${error.message}`);
  if (!deal) return null;
  const stage = HUBSPOT_STAGE_KEYS[deal.stage_id ?? ""];
  if (!stage) return null;

  const since = new Date(now.getTime() - 30 * DAY_MS).toISOString();
  const [activities, historyRes, linksRes, directory, rigor, summaryRes, countsRes] = await Promise.all([
    db.rpc("deal_activities", { p_deal_id: dealId, p_limit: TIMELINE_LIMIT }),
    db.from("hubspot_deal_stage_history").select("stage_id, entered_at, updated_by_user_id").eq("deal_id", dealId).order("entered_at"),
    db.from("hubspot_associations").select("to_type, to_id").eq("from_type", "deal").eq("from_id", dealId),
    loadOwnerDirectory(),
    loadRigorSettings(),
    // Worked out in the database over all of the deal's activity, so these
    // match the deal list however long the history is.
    db.rpc("deal_activity_summary", { p_deal_id: dealId }),
    db.rpc("deal_activity_counts", { p_deal_id: dealId, p_since: since }),
  ]);
  if (activities.error) throw new Error(`Couldn't read activity: ${activities.error.message}`);
  if (summaryRes.error) throw new Error(`Couldn't read the activity summary: ${summaryRes.error.message}`);
  if (countsRes.error) throw new Error(`Couldn't count recent activity: ${countsRes.error.message}`);
  const summary = (summaryRes.data as { last_touch_at: string | null; demo_at: string | null; first_call_or_email_after_demo_at: string | null; next_meeting_at: string | null; next_task_at: string | null }[])[0];
  const counts = countsRes.data as { type: string; disposition: string | null; n: number }[];

  const history = { data: must(historyRes, "stage history") };
  const links = must(linksRes, "the deal's links");
  const nameByOwner = new Map([...directory.values()].map((o) => [o.id, o.name]));
  const nameByUser = new Map([...directory.values()].filter((o) => o.userId).map((o) => [o.userId!, o.name]));

  const contactIds = links.filter((l) => l.to_type === "contact").map((l) => l.to_id);
  const companyId = links.find((l) => l.to_type === "company")?.to_id;
  const [contactsRes, companyRes] = await Promise.all([
    contactIds.length
      ? db.from("hubspot_contacts").select("id, first_name, last_name, email, job_title, company_name").in("id", contactIds.slice(0, 50)).eq("archived", false)
      : Promise.resolve({ data: [] as { id: number; first_name: string | null; last_name: string | null; email: string | null; job_title: string | null; company_name: string | null }[] }),
    companyId ? db.from("hubspot_companies").select("id, name, city, state, domain").eq("id", companyId).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  const contacts = { data: must(contactsRes as { data: { id: number; first_name: string | null; last_name: string | null; email: string | null; job_title: string | null; company_name: string | null }[] | null; error: { message: string } | null }, "contacts") };
  const company = { data: must(companyRes as { data: { id: number; name: string | null; city: string | null; state: string | null; domain: string | null } | null; error: { message: string } | null }, "the company") };
  const firstContact = (contacts.data ?? [])[0];

  const acts = (activities.data as ActivityRow[]).filter((a) => a.occurred_at);
  const hist = history.data ?? [];
  const label = (id: string) => STAGE_LABELS[HUBSPOT_STAGE_KEYS[id]] ?? id;
  const timeline = [...activityItems(acts, nameByOwner), ...stageItems(hist, label, nameByUser)].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));

  // Same rules and the same database summary as the deal list.
  const lateIds = new Set(Object.entries(HUBSPOT_STAGE_KEYS).filter(([, k]) => LATE_STAGES.includes(k)).map(([id]) => id));
  const lastEntry = (sid: string) => [...hist].reverse().find((h) => h.stage_id === sid)?.entered_at ?? null;
  const r = rigorFor(
    {
      stage,
      amountMonthly: deal.amount,
      enteredStageAt: lastEntry(deal.stage_id!),
      latestDemoHeldAt: summary?.demo_at ?? lastEntry("qualifiedtobuy"),
      firstLateStageAt: hist.find((h) => lateIds.has(h.stage_id))?.entered_at ?? null,
      nextStep: deal.next_step,
      nextStepDate: deal.next_step_date,
      nextActivityAt: deal.next_activity_at,
      nextMeetingAt: summary?.next_meeting_at ?? deal.next_meeting_at,
      nextTaskAt: summary?.next_task_at ?? null,
      lastTouchAt: summary?.last_touch_at ?? null,
      firstCallOrEmailAfterDemoAt: summary?.first_call_or_email_after_demo_at ?? null,
    },
    rigor,
    now,
  );

  const byOutcome: Record<string, number> = {};
  for (const c of counts.filter((x) => x.type === "call")) byOutcome[c.disposition ?? "unknown"] = (byOutcome[c.disposition ?? "unknown"] ?? 0) + c.n;
  const total = (type: string) => counts.filter((x) => x.type === type).reduce((a, x) => a + x.n, 0);

  return {
    deal: {
      id: deal.id,
      name: deal.name ?? `Deal ${deal.id}`,
      stage,
      stageLabel: STAGE_LABELS[stage],
      amountMonthly: deal.amount,
      owner: deal.owner_id !== null ? (nameByOwner.get(deal.owner_id) ?? "Unknown owner") : "Unknown owner",
      open: r.open,
      createdAt: deal.created_at,
    },
    company: company.data ? { id: company.data.id, name: company.data.name, city: company.data.city, state: company.data.state, domain: company.data.domain } : null,
    mainContact: firstContact
      ? { name: [firstContact.first_name, firstContact.last_name].filter(Boolean).join(" ") || firstContact.email || "Unnamed contact", jobTitle: firstContact.job_title, email: firstContact.email }
      : null,
    contactCount: contactIds.length,
    daysSinceTouch: r.daysSinceTouch,
    touchLevel: r.touchLevel,
    daysInStage: r.daysInStage,
    nextStepLabel: r.nextStepLabel,
    flags: r.flags,
    last30: { calls: total("call"), byOutcome, emails: total("email"), meetings: total("meeting") },
    timeline,
    timelineCapped: acts.length >= TIMELINE_LIMIT,
  };
}
