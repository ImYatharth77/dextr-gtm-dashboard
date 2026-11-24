import "server-only";
import { loadForecastDeals, loadMembers, loadPlan, loadSettings } from "@/lib/forecast/load";
import { pacificDateKey } from "@/lib/time/pacific";
import { firstQuarter, quarterOf, repQuarter, type Quarter, type RepQuarter, type WonDeal } from "./engine";

export type RepZones = { ownerId: number; name: string; role: string; rampStartMonth: string | null; quarters: RepQuarter[] };

/** The quarters anyone can be shown: from the earliest ramp start to today's. */
export type ZoneBounds = { today: string; first: Quarter; current: Quarter };


/**
 * Every sales rep's zones for the quarters `pick` chooses (given the
 * bounds), reps A to Z (never ranked). Any year works: the numbers are
 * worked out from the deals and ramp targets each time. Whatever else
 * `pick` returns comes back with the result.
 */
export async function loadZones<T extends { quarters: Quarter[] }>(now: Date, pick: (bounds: ZoneBounds) => T): Promise<ZoneBounds & T & { reps: RepZones[] }> {
  const [deals, members, settings, plan] = await Promise.all([loadForecastDeals(), loadMembers(), loadSettings(), loadPlan()]);
  // Same won ACV as the forecast: Amount x 12, the assumed fee when blank.
  const won: WonDeal[] = deals
    .filter((d) => d.stage === "closed_won")
    .map((d) => ({ id: d.id, ownerId: d.ownerId, acv: (d.amountMonthly ?? settings.missingAmountMonthly) * 12, closedOn: d.closedOn }));
  const today = pacificDateKey(now);
  const sellers = members.filter((m) => m.role === "rep" || m.role === "enterprise");
  const bounds = { today, first: firstQuarter(sellers, today), current: quarterOf(today) };
  const picked = pick(bounds);
  const { quarters } = picked;
  const reps = sellers
    .map((m) => ({ ownerId: m.ownerId, name: m.name, role: m.role, rampStartMonth: m.rampStartMonth, quarters: quarters.map((q) => repQuarter(m, won, q, plan)) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { ...bounds, ...picked, reps };
}
