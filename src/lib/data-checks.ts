import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import { must, readDeals, readTeam } from "@/lib/data/base";
import { loadOwnerDirectory } from "@/lib/owners";
import { periodRange, workingDaysWindowStart } from "@/lib/time/pacific";

// The checks that data is reaching HubSpot: calls made in Aircall but missing
// from HubSpot today, and people with open deals but no emails logged. Home
// shows them as a banner, Activity as tables; both read them from here.

/** How far back the Gmail check looks, in working days. */
export const GMAIL_WINDOW_DAYS = 3;

export type CallCheck = { ownerId: number; name: string; shortName: string; aircall: number; hubspot: number; missing: number };
export type EmailCheck = { ownerId: number; name: string; shortName: string; emails: number; openDeals: number; problem: boolean };
export type DataChecks = { aircallConnected: boolean; calls: CallCheck[]; emails: EmailCheck[] };

const CLOSED = new Set(["closedwon", "closedlost"]);

export const loadDataChecks = cache(async (db: SupabaseClient, now: Date = new Date()): Promise<DataChecks> => {
  const today = periodRange("today", now);
  const [team, deals, directory, aircallAny, emailsRes] = await Promise.all([
    readTeam(db),
    readDeals(db),
    loadOwnerDirectory(db),
    db.from("aircall_calls").select("id").limit(1),
    db.rpc("emails_logged_since", { p_since: workingDaysWindowStart(GMAIL_WINDOW_DAYS, now).toISOString() }),
  ]);
  const aircallConnected = must(aircallAny, "Aircall calls").length > 0;
  const emailsBy = new Map(must(emailsRes as { data: { owner_id: number; emails: number }[] | null; error: { message: string } | null }, "logged emails").map((e) => [e.owner_id, e.emails]));
  const openBy = new Map<number, number>();
  for (const d of deals) if (d.owner_id !== null && !CLOSED.has(d.stage_id ?? "")) openBy.set(d.owner_id, (openBy.get(d.owner_id) ?? 0) + 1);
  const person = (id: number) => ({ ownerId: id, name: directory.get(id)?.name ?? `Owner ${id}`, shortName: directory.get(id)?.shortName ?? `Owner ${id}` });

  const sellers = team.filter((t) => t.role === "rep" || t.role === "enterprise" || t.role === "leadership");
  const emails: EmailCheck[] = sellers.map((t) => {
    const n = emailsBy.get(t.hubspot_owner_id) ?? 0;
    const open = openBy.get(t.hubspot_owner_id) ?? 0;
    return { ...person(t.hubspot_owner_id), emails: n, openDeals: open, problem: open > 0 && n === 0 };
  });

  let calls: CallCheck[] = [];
  if (aircallConnected) {
    const reps = team.filter((t) => t.role === "rep");
    const [aircallRes, hubspotRes] = await Promise.all([
      db.rpc("aircall_call_stats", { p_start: today.start.toISOString(), p_end: today.end.toISOString() }),
      // Today's outbound HubSpot calls (a few hundred at most), counted here in one read.
      db
        .from("hubspot_activities")
        .select("owner_id")
        .eq("type", "call")
        .eq("direction", "OUTBOUND")
        .eq("archived", false)
        .is("duplicate_of", null)
        .gte("occurred_at", today.start.toISOString())
        .lt("occurred_at", today.end.toISOString())
        .limit(5000),
    ]);
    const aircallBy = new Map(must(aircallRes as { data: { user_email: string; calls: number }[] | null; error: { message: string } | null }, "Aircall call counts").map((r) => [r.user_email, Number(r.calls)]));
    const hubspotBy = new Map<number, number>();
    for (const r of must(hubspotRes, "HubSpot calls")) if (r.owner_id !== null) hubspotBy.set(r.owner_id, (hubspotBy.get(r.owner_id) ?? 0) + 1);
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
    out.push(`${noEmail.join(", ")} ${noEmail.length === 1 ? "has" : "have"} open deals but no emails logged in HubSpot in the last ${GMAIL_WINDOW_DAYS} working days.`);
  }
  return out;
}
