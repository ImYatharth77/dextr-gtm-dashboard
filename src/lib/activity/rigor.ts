// The Activity screen's "nothing slips" flags, as a pure function.
// Times are ISO instants; dates are Pacific "YYYY-MM-DD".

import { LATE_STAGES, daysBetween, type StageKey } from "@/lib/forecast/engine";
import type { RigorSettings } from "@/lib/settings";
import { pacificDateKey, pacificDaysBetween } from "@/lib/time/pacific";

const DAY_MS = 86_400_000;

export type RigorInput = {
  stage: StageKey;
  amountMonthly: number | null;
  /** When it last entered its current stage. */
  enteredStageAt: string | null;
  /** When it last entered Demo Held (for the 24-hour follow-up check). */
  latestDemoHeldAt: string | null;
  /** When it first reached Demo Held or a later stage (for "past due"). */
  firstLateStageAt: string | null;
  nextStep: string | null;
  nextStepDate: string | null;
  nextActivityAt: string | null;
  nextMeetingAt: string | null;
  nextTaskAt: string | null;
  lastTouchAt: string | null;
  firstCallOrEmailAfterDemoAt: string | null;
};

export type Flag = "no_recent_touch" | "no_next_step" | "no_follow_up_after_demo" | "stuck" | "past_due" | "no_amount";

export const FLAG_LABELS: Record<Flag, string> = {
  no_recent_touch: "No recent touch",
  no_next_step: "No next step",
  no_follow_up_after_demo: "No follow-up after demo",
  stuck: "Stuck",
  past_due: "Past due",
  no_amount: "No amount",
};

export type RigorResult = {
  open: boolean;
  daysSinceTouch: number | null;
  /** 0 fine, 1 amber, 2 orange, 3 red. */
  touchLevel: 0 | 1 | 2 | 3;
  daysInStage: number | null;
  nextStepLabel: string | null;
  flags: Flag[];
};

export function rigorFor(d: RigorInput, settings: RigorSettings, now: Date): RigorResult {
  const open = d.stage !== "closed_won" && d.stage !== "closed_lost";
  const today = pacificDateKey(now);
  const nowMs = now.getTime();
  const [warn, worse, worst] = settings.touchWarningDays;

  const daysSinceTouch = d.lastTouchAt ? pacificDaysBetween(d.lastTouchAt, now) : null;
  const touchLevel: RigorResult["touchLevel"] =
    daysSinceTouch === null ? 3 : daysSinceTouch > worst ? 3 : daysSinceTouch > worse ? 2 : daysSinceTouch > warn ? 1 : 0;
  const daysInStage = d.enteredStageAt ? pacificDaysBetween(d.enteredStageAt, now) : null;

  const future = (iso: string | null) => (iso && Date.parse(iso) > nowMs ? iso : null);
  const nextStepDate = d.nextStepDate && d.nextStepDate >= today ? d.nextStepDate : null;
  const meeting = future(d.nextMeetingAt);
  const task = future(d.nextTaskAt);
  const activity = future(d.nextActivityAt);
  const nextStepLabel = nextStepDate
    ? `${d.nextStep ?? "Next step"}, ${short(nextStepDate)}`
    : meeting
      ? `Meeting ${short(pacificDateKey(meeting))}`
      : task
        ? `Task due ${short(pacificDateKey(task))}`
        : activity
          ? `Activity ${short(pacificDateKey(activity))}`
          : null;

  const flags: Flag[] = [];
  if (open) {
    if (daysSinceTouch === null || daysSinceTouch > warn) flags.push("no_recent_touch");
    if (!nextStepLabel) flags.push("no_next_step");
    if (d.stage === "demo_held" && d.latestDemoHeldAt) {
      const due = Date.parse(d.latestDemoHeldAt) + DAY_MS;
      const followed = d.firstCallOrEmailAfterDemoAt !== null && Date.parse(d.firstCallOrEmailAfterDemoAt) <= due;
      if (nowMs >= due && !followed) flags.push("no_follow_up_after_demo");
    }
    if (daysInStage !== null && daysInStage > settings.stuckDays) flags.push("stuck");
    if (LATE_STAGES.includes(d.stage) && d.firstLateStageAt && daysBetween(pacificDateKey(d.firstLateStageAt), today) > settings.pastDueDaysAfterDemoHeld) {
      flags.push("past_due");
    }
    if (LATE_STAGES.includes(d.stage) && d.amountMonthly === null) flags.push("no_amount");
  }

  return { open, daysSinceTouch, touchLevel, daysInStage, nextStepLabel, flags };
}

function short(date: string): string {
  const [, m, day] = date.split("-").map(Number);
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${day}`;
}
