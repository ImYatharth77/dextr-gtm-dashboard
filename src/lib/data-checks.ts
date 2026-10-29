import "server-only";
import { cache } from "react";
import { requireSection } from "@/lib/auth";
import { readDeals, readTeam } from "@/lib/data/base";
import { cachedAircallConnected, cachedHubSpotCallOwners, cachedRpc, SYNCED } from "@/lib/data/cached";
import { loadOwnerDirectory } from "@/lib/owners";
import { periodRange, workingDaysWindowStart } from "@/lib/time/pacific";

// The checks that data is reaching HubSpot: calls made in Aircall but missing
// from HubSpot today, and people with open deals but no emails sent outside Dextr. Home
// shows them as a banner, Activity as tables; both read them from here.

/** How far back the Gmail check looks, in working days. */
export const GMAIL_WINDOW_DAYS = 3;

export type CallCheck = { ownerId: number; name: string; shortName: string; aircall: number; hubspot: number; missing: number };
export type EmailCheck = { ownerId: number; name: string; shortName: string; emails: number; openDeals: number; problem: boolean };
export type DataChecks = { aircallConnected: boolean; calls: CallCheck[]; emails: EmailCheck[] };

const CLOSED = new Set(["closedwon", "closedlost"]);

export const loadDataChecks = cache(async (now: Date = new Date()): Promise<DataChecks> => {
  await requireSection("sales");
  const today = periodRange("today", now);
  const [team, deals, directory, aircallConnected, emailRows] = await Promise.all([
    readTeam(),
    readDeals(),
    loadOwnerDirectory(),
    cachedAircallConnected(),
    cachedRpc<{ owner_id: number; emails: number }>(SYNCED, "emails_logged_since", { p_since: workingDaysWindowStart(GMAIL_WINDOW_DAYS, now).toISOString() }),
  ]);
  const emailsBy = new Map(emailRows.map((e) => [e.owner_id, e.emails]));
  const openBy = new Map<number, number>();
  for (const d of deals) if (d.owner_id !== null && !CLOSED.has(d.stage_id ?? "")) openBy.set(d.owner_id, (openBy.get(d.owner_id) ?? 0) + 1);
  const person = (id: number) => ({ ownerId: id, name: directory.get(id)?.name ?? `Owner ${id}`, shortName: directory.get(id)?.shortName ?? `Owner ${id}` });

  // Everyone who sells, unless Settings → Team says their email isn't logged in HubSpot.
  const sellers = team.filter((t) => (t.role === "rep" || t.role === "enterprise" || t.role === "leadership") && t.email_check !== false);
  const emails: EmailCheck[] = sellers.map((t) => {
    const n = emailsBy.get(t.hubspot_owner_id) ?? 0;
    const open = openBy.get(t.hubspot_owner_id) ?? 0;
    return { ...person(t.hubspot_owner_id), emails: n, openDeals: open, problem: open > 0 && n === 0 };
  });

  let calls: CallCheck[] = [];
  if (aircallConnected) {
    const reps = team.filter((t) => t.role === "rep");
    const [aircallRows, hubspotOwners] = await Promise.all([
      cachedRpc<{ user_email: string; calls: number }>(SYNCED, "aircall_call_stats", { p_start: today.start.toISOString(), p_end: today.end.toISOString() }),
      // Today's outbound HubSpot calls (a few hundred at most), counted here.
      cachedHubSpotCallOwners(today.start.toISOString(), today.end.toISOString()),
    ]);
    const aircallBy = new Map(aircallRows.map((r) => [r.user_email, Number(r.calls)]));
    const hubspotBy = new Map<number, number>();
    for (const owner of hubspotOwners) if (owner !== null) hubspotBy.set(owner, (hubspotBy.get(owner) ?? 0) + 1);
    calls = reps.map((t) => {
      const aircall = aircallBy.get(t.email?.toLowerCase() ?? "") ?? 0;
      const hubspot = hubspotBy.get(t.hubspot_owner_id) ?? 0;
      return { ...person(t.hubspot_owner_id), aircall, hubspot, missing: Math.max(0, aircall - hubspot) };
    });
  }
  return { aircallConnected, calls, emails };
});

/** The checks as sentences for Home's banner; empty when all is well. */
export function dataCheckSentences(c: DataChecks): string[] {
  const out: string[] = [];
  const missing = c.calls.filter((r) => r.missing > 0);
  if (missing.length) {
    const total = missing.reduce((s, r) => s + r.missing, 0);
    out.push(`${total} call${total === 1 ? "" : "s"} today ${total === 1 ? "is" : "are"} in Aircall but missing from HubSpot (${missing.map((r) => `${r.shortName} ${r.missing}`).join(", ")}).`);
  }
  const noEmail = c.emails.filter((r) => r.problem).map((r) => r.shortName);
  if (noEmail.length) {
    out.push(`${noEmail.join(", ")} ${noEmail.length === 1 ? "has" : "have"} open deals but no emails sent to prospects (logged in HubSpot) in the last ${GMAIL_WINDOW_DAYS} working days.`);
  }
  return out;
}
