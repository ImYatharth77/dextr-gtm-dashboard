// The Activity screen's "Needs attention" queue: open deals with warnings,
// worst first, grouped by owner, each warning with what to do about it.
// Pure, so the ranking is unit-tested (attention.test.ts).

import type { RigorSettings } from "@/lib/settings";
import { FLAG_LABELS, type Flag } from "./rigor";

export type AttentionInput = {
  id: number;
  name: string;
  open: boolean;
  owner: string;
  stageLabel: string;
  acv: number | null;
  daysSinceTouch: number | null;
  touchLevel: 0 | 1 | 2 | 3;
  daysInStage: number | null;
  flags: Flag[];
  /** Marked pushed / inactive by its owner: timing warnings don't apply. */
  pushed: boolean;
};

export type Fix = { flag: Flag; label: string; fix: string; level: 1 | 2 | 3 };

// How much each warning weighs when ranking deals. A missed demo follow-up
// is the most urgent; a missing amount only affects the forecast.
const WEIGHT: Record<Flag, number> = { no_follow_up_after_demo: 40, past_due: 30, no_recent_touch: 10, stuck: 10, no_amount: 5 };
// Warnings a pushed deal has been excused from.
const TIMING_FLAGS: Flag[] = ["stuck", "past_due"];

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/** What each warning means for this deal and what to do about it, worst first. */
export function fixesFor(d: AttentionInput, settings: RigorSettings): Fix[] {
  const flags = d.pushed ? d.flags.filter((f) => !TIMING_FLAGS.includes(f)) : d.flags;
  return flags
    .map((flag): Fix | null => {
      const label = FLAG_LABELS[flag];
      switch (flag) {
        case "no_follow_up_after_demo":
          return { flag, label, level: 3, fix: "No call or email within a day of the demo. Follow up today." };
        case "past_due":
          return { flag, label, level: 3, fix: `Over ${days(settings.pastDueDaysAfterDemoHeld)} since the demo. Close it, or mark it pushed below.` };
        case "no_recent_touch":
          return d.daysSinceTouch === null
            ? { flag, label, level: 3, fix: "Never contacted. Call or email them and log it in HubSpot." }
            : { flag, label, level: Math.max(1, d.touchLevel) as 1 | 2 | 3, fix: `No call, email or meeting for ${days(d.daysSinceTouch)}. Get in touch.` };
        case "stuck":
          return { flag, label, level: 2, fix: `In ${d.stageLabel} for ${days(d.daysInStage ?? settings.stuckDays + 1)}. Move it on, or mark it lost.` };
        case "no_amount":
          return { flag, label, level: 1, fix: "No amount. Add the monthly fee in HubSpot so it counts in the forecast." };
        default:
          // A warning this version doesn't know (one that was retired, say) is skipped rather than breaking the list.
          return null;
      }
    })
    .filter((f): f is Fix => f !== null)
    .sort((a, b) => WEIGHT[b.flag] - WEIGHT[a.flag]);
}

/** How urgent a deal is: the sum of its warnings' weights; going untouched for longer weighs more. */
export function urgency(fixes: Fix[]): number {
  return fixes.reduce((s, f) => s + (f.flag === "no_recent_touch" ? WEIGHT[f.flag] * f.level : WEIGHT[f.flag]), 0);
}

export type AttentionDeal<T extends AttentionInput> = { deal: T; fixes: Fix[]; urgency: number };
export type AttentionGroup<T extends AttentionInput> = { owner: string; deals: AttentionDeal<T>[] };

/**
 * Open deals that need something done, grouped by owner. Within a group the
 * most urgent deal comes first (then the bigger one, then the longest
 * untouched); the owner with the most to do comes first.
 */
export function attentionQueue<T extends AttentionInput>(deals: T[], settings: RigorSettings): AttentionGroup<T>[] {
  const groups = new Map<string, AttentionDeal<T>[]>();
  for (const deal of deals) {
    if (!deal.open) continue;
    const fixes = fixesFor(deal, settings);
    if (!fixes.length) continue;
    const list = groups.get(deal.owner) ?? groups.set(deal.owner, []).get(deal.owner)!;
    list.push({ deal, fixes, urgency: urgency(fixes) });
  }
  const untouched = (d: AttentionInput) => d.daysSinceTouch ?? Number.MAX_SAFE_INTEGER;
  return [...groups.entries()]
    .map(([owner, list]) => ({
      owner,
      deals: list.sort((a, b) => b.urgency - a.urgency || (b.deal.acv ?? 0) - (a.deal.acv ?? 0) || untouched(b.deal) - untouched(a.deal) || a.deal.name.localeCompare(b.deal.name)),
    }))
    .sort((a, b) => b.deals.length - a.deals.length || a.owner.localeCompare(b.owner));
}
