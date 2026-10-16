import type { Metadata } from "next";
import { Suspense } from "react";
import { requireProfile } from "@/lib/auth";
import { loadActivity } from "@/lib/activity/load";
import { loadMembers } from "@/lib/forecast/load";
import { readAll } from "@/lib/read-all";
import { createClient } from "@/lib/supabase/server";
import { periodRange, workingDaysWindowStart } from "@/lib/time/pacific";
import { ActivityList } from "./activity-list";
import { Loading } from "@/components/loading";

export const metadata: Metadata = { title: "Activity" };

const GMAIL_WINDOW_DAYS = 3;

async function Activity() {
  const me = await requireProfile();
  const db = await createClient();
  // Same rule as the database's can_override_deal: you own a deal if your
  // login email is the HubSpot owner's email.
  const [{ deals, rigor, owners }, hubspotOwners] = await Promise.all([
    loadActivity(db),
    readAll<{ id: number; email: string | null }>(db, "hubspot_owners", "id, email", ["id"]),
  ]);
  const mine = hubspotOwners.find((o) => o.email && o.email.toLowerCase() === me.email.toLowerCase());
  return (
    <ActivityList
      deals={deals}
      owners={owners}
      touchLevels={rigor.touchWarningDays}
      myOwnerId={mine?.id ?? null}
      isAdmin={me.role === "admin"}
    />
  );
}

async function DataChecks() {
  const db = await createClient();
  const now = new Date();
  const today = periodRange("today", now);
  const since = workingDaysWindowStart(GMAIL_WINDOW_DAYS, now).toISOString();

  const [members, emails, openDeals, aircallAny] = await Promise.all([
    loadMembers(db),
    db.rpc("emails_logged_since", { p_since: since }),
    readAll<{ id: number; owner_id: number | null; stage_id: string | null }>(db, "hubspot_deals", "id, owner_id, stage_id", ["id"], [["archived", false]]),
    db.from("aircall_calls").select("id").limit(1),
  ]);
  if (emails.error) throw new Error(`Couldn't count logged emails: ${emails.error.message}`);
  const emailsBy = new Map(((emails.data ?? []) as { owner_id: number; emails: number }[]).map((e) => [e.owner_id, e.emails]));
  const openBy = new Map<number, number>();
  for (const d of openDeals) if (d.owner_id && d.stage_id !== "closedwon" && d.stage_id !== "closedlost") openBy.set(d.owner_id, (openBy.get(d.owner_id) ?? 0) + 1);
  const sellers = members.filter((m) => m.role === "rep" || m.role === "enterprise" || m.role === "leadership");
  const callers = members.filter((m) => m.role === "rep");
  const aircallConnected = !aircallAny.error && (aircallAny.data?.length ?? 0) > 0;

  let callRows: { name: string; aircall: number; hubspot: number }[] = [];
  if (aircallConnected) {
    // Exact counts from the database; reading rows would stop at Supabase's 1,000-row limit.
    const from = today.start.toISOString();
    const to = today.end.toISOString();
    callRows = await Promise.all(
      callers.map(async (m) => {
        const [ac, hs] = await Promise.all([
          m.email
            ? db.from("aircall_calls").select("id", { count: "exact", head: true }).eq("direction", "outbound").eq("user_email", m.email.toLowerCase()).gte("started_at", from).lt("started_at", to)
            : Promise.resolve({ count: 0 }),
          db.from("hubspot_activities").select("id", { count: "exact", head: true }).eq("type", "call").eq("direction", "OUTBOUND").eq("archived", false).is("duplicate_of", null).eq("owner_id", m.ownerId).gte("occurred_at", from).lt("occurred_at", to),
        ]);
        return { name: m.name, aircall: ac.count ?? 0, hubspot: hs.count ?? 0 };
      }),
    );
  }

  return (
    <section className="section" style={{ gap: 14 }}>
      <h2>Data checks</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(380px, 100%), 1fr))", gap: 32 }}>
        <div className="section" style={{ gap: 8 }}>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Calls synced to HubSpot, today</h3>
          {aircallConnected ? (
            <div className="table-scroll">
              <table className="num-table">
                <thead>
                  <tr>
                    <th>Rep</th>
                    <th>In Aircall</th>
                    <th>In HubSpot</th>
                    <th>Missing</th>
                  </tr>
                </thead>
                <tbody>
                  {callRows.map((r) => {
                    const missing = Math.max(0, r.aircall - r.hubspot);
                    return (
                      <tr key={r.name}>
                        <td>{r.name}</td>
                        <td>{r.aircall}</td>
                        <td>{r.hubspot}</td>
                        <td className={missing ? "warn" : undefined}>{missing}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="notice">
              Waiting for the Aircall connection. Once the Aircall API key is added, this compares each rep&apos;s calls in
              Aircall with the calls logged in HubSpot.
            </p>
          )}
        </div>
        <div className="section" style={{ gap: 8 }}>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Emails logged in HubSpot, last {GMAIL_WINDOW_DAYS} working days</h3>
          <div className="table-scroll">
            <table className="num-table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Emails logged</th>
                  <th>Open deals</th>
                  <th className="left">Status</th>
                </tr>
              </thead>
              <tbody>
                {sellers.map((m) => {
                  const n = emailsBy.get(m.ownerId) ?? 0;
                  const open = openBy.get(m.ownerId) ?? 0;
                  const bad = open > 0 && n === 0;
                  return (
                    <tr key={m.ownerId}>
                      <td>{m.name}</td>
                      <td>{n}</td>
                      <td>{open}</td>
                      <td className={bad ? "left warn" : "left"}>{bad ? "Check Gmail connection" : open === 0 && n === 0 ? "No open deals" : "Looks fine"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function ActivityPage() {
  return (
    <>
      <Suspense fallback={<Loading label="Loading deals" lines={6} />}>
        <Activity />
      </Suspense>
      <Suspense fallback={<Loading label="Loading data checks" />}>
        <DataChecks />
      </Suspense>
    </>
  );
}
