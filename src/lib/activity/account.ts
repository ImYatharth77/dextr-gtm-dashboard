import type { SupabaseClient } from "@supabase/supabase-js";
import { HUBSPOT_STAGE_KEYS, LATE_STAGES, STAGE_LABELS, type StageKey } from "@/lib/forecast/engine";
import { loadRigorSettings } from "@/lib/settings";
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
};

export type Account = {
  deal: { id: number; name: string; stage: StageKey; stageLabel: string; amountMonthly: number | null; owner: string; open: boolean; createdAt: string | null };
  company: { name: string | null; city: string | null; state: string | null; domain: string | null } | null;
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

const TIMELINE_LIMIT = 200;

const DAY_MS = 86_400_000;

export async function loadAccount(db: SupabaseClient, dealId: number, now: Date = new Date()): Promise<Account | null> {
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
  const [activities, history, links, members, owners, rigor, summaryRes, countsRes] = await Promise.all([
    db.rpc("deal_activities", { p_deal_id: dealId, p_limit: TIMELINE_LIMIT }),
    db.from("hubspot_deal_stage_history").select("stage_id, entered_at, updated_by_user_id").eq("deal_id", dealId).order("entered_at"),
    db.from("hubspot_associations").select("to_type, to_id").eq("from_type", "deal").eq("from_id", dealId),
    db.from("team_members").select("hubspot_owner_id, display_name"),
    db.from("hubspot_owners").select("id, user_id, first_name, last_name"),
    loadRigorSettings(db),
    // Worked out in the database over all of the deal's activity, so these
    // match the Activity screen however long the history is.
    db.rpc("deal_activity_summary", { p_deal_id: dealId }),
    db.rpc("deal_activity_counts", { p_deal_id: dealId, p_since: since }),
  ]);
  if (activities.error) throw new Error(`Couldn't read activity: ${activities.error.message}`);
  if (summaryRes.error) throw new Error(`Couldn't read the activity summary: ${summaryRes.error.message}`);
  if (countsRes.error) throw new Error(`Couldn't count recent activity: ${countsRes.error.message}`);
  const summary = (summaryRes.data as { last_touch_at: string | null; demo_at: string | null; first_call_or_email_after_demo_at: string | null; next_meeting_at: string | null; next_task_at: string | null }[])[0];
  const counts = countsRes.data as { type: string; disposition: string | null; n: number }[];

  const nameByOwner = new Map<number, string>();
  for (const o of owners.data ?? []) nameByOwner.set(o.id, [o.first_name, o.last_name].filter(Boolean).join(" "));
  for (const m of members.data ?? []) nameByOwner.set(m.hubspot_owner_id, m.display_name);
  const nameByUser = new Map<number, string>();
  for (const o of owners.data ?? []) if (o.user_id) nameByUser.set(o.user_id, nameByOwner.get(o.id) ?? "");

  const contactIds = (links.data ?? []).filter((l) => l.to_type === "contact").map((l) => l.to_id);
  const companyId = (links.data ?? []).find((l) => l.to_type === "company")?.to_id;
  const [contacts, company] = await Promise.all([
    contactIds.length
      ? db.from("hubspot_contacts").select("id, first_name, last_name, email, job_title, company_name").in("id", contactIds.slice(0, 50)).eq("archived", false)
      : Promise.resolve({ data: [] as { id: number; first_name: string | null; last_name: string | null; email: string | null; job_title: string | null; company_name: string | null }[] }),
    companyId ? db.from("hubspot_companies").select("name, city, state, domain").eq("id", companyId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const firstContact = (contacts.data ?? [])[0];

  type ActRow = { type: TimelineItem["kind"]; id: number; occurred_at: string | null; owner_id: number | null; title: string | null; body: string | null; direction: string | null; status: string | null; duration_ms: number | null; details: Record<string, string | undefined> };
  const acts = (activities.data as ActRow[]).filter((a) => a.occurred_at);

  const hist = history.data ?? [];
  const stageItems: TimelineItem[] = hist.map((h, i) => ({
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
    fromStage: i > 0 ? (STAGE_LABELS[HUBSPOT_STAGE_KEYS[hist[i - 1].stage_id]] ?? hist[i - 1].stage_id) : null,
    toStage: STAGE_LABELS[HUBSPOT_STAGE_KEYS[h.stage_id]] ?? h.stage_id,
  }));
  const actItems: TimelineItem[] = acts.map((a) => ({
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
  const timeline = [...actItems, ...stageItems].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));

  // Same rules and the same database summary as the Activity screen.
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
    company: company.data ? { name: company.data.name, city: company.data.city, state: company.data.state, domain: company.data.domain } : null,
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

/** Deals whose name matches a search, live ones first by name. */
export async function searchDeals(db: SupabaseClient, q: string) {
  const term = q.trim().replace(/[%_,()]/g, " ").slice(0, 80);
  let query = db.from("hubspot_deals").select("id, name, stage_id, owner_id").eq("archived", false).order("name").limit(100);
  if (term) query = query.ilike("name", `%${term}%`);
  const { data, error } = await query;
  if (error) throw new Error(`Couldn't search deals: ${error.message}`);
  return (data ?? []).map((d) => ({ id: d.id as number, name: (d.name as string | null) ?? `Deal ${d.id}`, stage: STAGE_LABELS[HUBSPOT_STAGE_KEYS[d.stage_id ?? ""]] ?? "Other pipeline", ownerId: d.owner_id as number | null }));
}
