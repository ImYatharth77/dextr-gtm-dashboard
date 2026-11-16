import { cache } from "react";
import { HUBSPOT_STAGE_KEYS, LATE_STAGES, STAGE_LABELS, TIMING_LABELS, type StageKey, type TimingStatus } from "@/lib/forecast/engine";
import { requireSection } from "@/lib/auth";
import { readDeals, readReconnects, readStageHistory } from "@/lib/data/base";
import { cachedRpcAll, SYNCED } from "@/lib/data/cached";
import { loadForecastView } from "@/lib/forecast/load";
import { loadOwnerDirectory, ownerName as nameOf } from "@/lib/owners";
import type { RigorSettings } from "@/lib/settings";
import { loadRigorSettings } from "@/lib/settings-load";
import { reconnectFor, type Reconnect } from "./reconnect";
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
  /** HubSpot's Deal Source: Glamping Show, VRMA, DAI, or null when not set. */
  source: string | null;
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
  /** Closed Lost deals: why, and when to reconnect (null when no "Resurface after" is set). */
  lostReason: string | null;
  reconnect: Reconnect | null;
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

/** Every live deal with its last touch, next step, timing and flags. */
export const loadActivity = cache(async (now: Date = new Date()): Promise<{ deals: ActivityDeal[]; rigor: RigorSettings }> => {
  await requireSection("sales", "company");
  const [deals, history, summary, view, rigor, directory, reconnects] = await Promise.all([
    readDeals(),
    readStageHistory(),
    cachedRpcAll<SummaryRow>(SYNCED, "deal_activity_summary", "deal_id"),
    loadForecastView(now),
    loadRigorSettings(),
    loadOwnerDirectory(),
    readReconnects(),
  ]);
  // Marks for the loss in question only: a deal lost again later can resurface again.
  const marks = new Map(reconnects.map((m) => [`${m.deal_id}:${Date.parse(m.lost_at)}`, { by: m.reconnected_by_name, at: m.reconnected_at }]));

  const histByDeal = new Map<number, { stage_id: string; entered_at: string }[]>();
  for (const h of history) (histByDeal.get(h.deal_id) ?? histByDeal.set(h.deal_id, []).get(h.deal_id)!).push(h);
  const summaryByDeal = new Map(summary.map((s) => [s.deal_id, s]));
  const forecastById = new Map(view.forecast.deals.map((d) => [d.id, d]));
  const lateIds = new Set(Object.entries(HUBSPOT_STAGE_KEYS).filter(([, k]) => LATE_STAGES.includes(k)).map(([id]) => id));
  const ownerName = (id: number | null) => (id !== null ? directory.get(id)?.name : undefined) ?? null;

  const reconnectAt = (id: number, lostAt: string | null, days: number | null) =>
    reconnectFor({ lostAt, resurfaceAfterDays: days, mark: lostAt ? (marks.get(`${id}:${Date.parse(lostAt)}`) ?? null) : null, now });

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
      owner: nameOf(directory, d.owner_id),
      acv: d.amount === null ? null : d.amount * 12,
      createdAt: d.created_at,
      source: d.deal_source,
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
      lostReason: stage === "closed_lost" ? d.closed_lost_reason : null,
      reconnect: stage === "closed_lost" ? reconnectAt(d.id, lastEntry("closedlost"), d.resurface_after_days) : null,
    });
  }

  return { deals: out, rigor };
});
