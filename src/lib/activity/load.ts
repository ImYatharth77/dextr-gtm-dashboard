import type { SupabaseClient } from "@supabase/supabase-js";
import { HUBSPOT_STAGE_KEYS, LATE_STAGES, STAGE_LABELS, TIMING_LABELS, type StageKey, type TimingStatus } from "@/lib/forecast/engine";
import { loadForecastView } from "@/lib/forecast/load";
import { loadRigorSettings, type RigorSettings } from "@/lib/settings";
import { rigorFor, type Flag } from "./rigor";

export type ActivityDeal = {
  id: number;
  name: string;
  stage: StageKey;
  stageLabel: string;
  open: boolean;
  ownerId: number | null;
  owner: string;
  acv: number | null; // null when no Amount
  createdAt: string | null;
  timing: TimingStatus | null;
  timingLabel: string | null;
  pushed: { by: string | null; at: string } | null;
  lastTouch: { at: string; type: string; title: string | null; direction: string | null; status: string | null; durationMs: number | null; disposition: string | null; ownerName: string | null } | null;
  daysSinceTouch: number | null;
  touchLevel: 0 | 1 | 2 | 3;
  daysInStage: number | null;
  nextStepLabel: string | null;
  flags: Flag[];
  touches30d: number;
};

type SummaryRow = {
  deal_id: number;
  last_touch_at: string | null;
  last_touch_type: string | null;
  last_touch_title: string | null;
  last_touch_owner_id: number | null;
  last_touch_direction: string | null;
  last_touch_status: string | null;
  last_touch_duration_ms: number | null;
  last_touch_disposition: string | null;
  demo_at: string | null;
  first_call_or_email_after_demo_at: string | null;
  next_meeting_at: string | null;
  next_task_at: string | null;
  touches_30d: number;
};

async function pages<T>(fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, what: string) {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await fetchPage(from, from + 999);
    if (error) throw new Error(`Couldn't read ${what}: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

/** Every live deal with its last touch, next step, timing and flags. */
export async function loadActivity(db: SupabaseClient, now: Date = new Date()): Promise<{ deals: ActivityDeal[]; rigor: RigorSettings; owners: { id: number; name: string }[] }> {
  const [deals, history, summary, view, rigor] = await Promise.all([
    pages<{ id: number; name: string | null; stage_id: string | null; owner_id: number | null; amount: number | null; created_at: string | null; next_step: string | null; next_step_date: string | null; next_activity_at: string | null; next_meeting_at: string | null }>(
      (a, b) => db.from("hubspot_deals").select("id, name, stage_id, owner_id, amount, created_at, next_step, next_step_date, next_activity_at, next_meeting_at").eq("archived", false).order("id").range(a, b),
      "deals",
    ),
    pages<{ deal_id: number; stage_id: string; entered_at: string }>(
      (a, b) => db.from("hubspot_deal_stage_history").select("deal_id, stage_id, entered_at").order("deal_id").order("entered_at").order("stage_id").range(a, b),
      "stage history",
    ),
    pages<SummaryRow>((a, b) => db.rpc("deal_activity_summary").order("deal_id").range(a, b), "activity summary"),
    loadForecastView(db, now),
    loadRigorSettings(db),
  ]);

  const histByDeal = new Map<number, { stage_id: string; entered_at: string }[]>();
  for (const h of history) (histByDeal.get(h.deal_id) ?? histByDeal.set(h.deal_id, []).get(h.deal_id)!).push(h);
  const summaryByDeal = new Map(summary.map((s) => [s.deal_id, s]));
  const forecastById = new Map(view.forecast.deals.map((d) => [d.id, d]));
  const lateIds = new Set(Object.entries(HUBSPOT_STAGE_KEYS).filter(([, k]) => LATE_STAGES.includes(k)).map(([id]) => id));
  const ownerName = (id: number | null) => (id !== null ? view.owners.get(id)?.name : undefined) ?? null;

  const out: ActivityDeal[] = [];
  for (const d of deals) {
    const stage = d.stage_id ? HUBSPOT_STAGE_KEYS[d.stage_id] : undefined;
    if (!stage) continue;
    const h = histByDeal.get(d.id) ?? []; // oldest first
    const lastEntry = (stageId: string) => [...h].reverse().find((x) => x.stage_id === stageId)?.entered_at ?? null;
    const s = summaryByDeal.get(d.id);
    const f = forecastById.get(d.id);
    const override = view.overrides.get(d.id);

    const r = rigorFor(
      {
        stage,
        amountMonthly: d.amount,
        enteredStageAt: d.stage_id ? lastEntry(d.stage_id) : null,
        // The 24-hour follow-up window runs from the demo meeting when one was logged.
        latestDemoHeldAt: s?.demo_at ?? lastEntry("qualifiedtobuy"),
        firstLateStageAt: h.find((x) => lateIds.has(x.stage_id))?.entered_at ?? null,
        nextStep: d.next_step,
        nextStepDate: d.next_step_date,
        nextActivityAt: d.next_activity_at,
        nextMeetingAt: s?.next_meeting_at ?? d.next_meeting_at,
        nextTaskAt: s?.next_task_at ?? null,
        lastTouchAt: s?.last_touch_at ?? null,
        firstCallOrEmailAfterDemoAt: s?.first_call_or_email_after_demo_at ?? null,
      },
      rigor,
      now,
    );

    out.push({
      id: d.id,
      name: d.name ?? `Deal ${d.id}`,
      stage,
      stageLabel: STAGE_LABELS[stage],
      open: r.open,
      ownerId: d.owner_id,
      owner: ownerName(d.owner_id) ?? "Unknown owner",
      acv: d.amount === null ? null : d.amount * 12,
      createdAt: d.created_at,
      timing: f?.timing ?? null,
      timingLabel: f ? TIMING_LABELS[f.timing] : stage === "closed_lost" ? "Lost" : null,
      pushed: override ? { by: override.setByName, at: override.setAt } : null,
      lastTouch: s?.last_touch_at
        ? {
            at: s.last_touch_at,
            type: s.last_touch_type ?? "activity",
            title: s.last_touch_title,
            direction: s.last_touch_direction,
            status: s.last_touch_status,
            durationMs: s.last_touch_duration_ms,
            disposition: s.last_touch_disposition,
            ownerName: ownerName(s.last_touch_owner_id),
          }
        : null,
      daysSinceTouch: r.daysSinceTouch,
      touchLevel: r.touchLevel,
      daysInStage: r.daysInStage,
      nextStepLabel: r.nextStepLabel,
      flags: r.flags,
      touches30d: s?.touches_30d ?? 0,
    });
  }

  const owners = [...new Map(out.filter((d) => d.ownerId !== null).map((d) => [d.ownerId!, d.owner])).entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { deals: out, rigor, owners };
}
