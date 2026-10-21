import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireProfile } from "@/lib/auth";
import { loadActivity } from "@/lib/activity/load";
import { readHubSpotOwners } from "@/lib/data/base";
import { GMAIL_WINDOW_DAYS, loadDataChecks } from "@/lib/data-checks";
import { AttentionList } from "./attention-list";
import { Loading } from "@/components/loading";

export const metadata: Metadata = { title: "Needs attention" };

async function Activity() {
  const me = await requireProfile();
  // Same rule as the database's can_override_deal: you own a deal if your
  // login email is the HubSpot owner's email.
  const [{ deals, rigor }, hubspotOwners] = await Promise.all([loadActivity(), readHubSpotOwners()]);
  const mine = hubspotOwners.find((o) => o.email && o.email.toLowerCase() === me.email.toLowerCase());
  return (
    <AttentionList deals={deals} rigor={rigor} myOwnerId={mine?.id ?? null} isAdmin={me.role === "admin"} />
  );
}

async function DataChecks() {
  // Per-request data: render at request time, never at build.
  await connection();
  const { aircallConnected, calls: callRows, emails: sellers } = await loadDataChecks();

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
                  {callRows.map((r) => (
                    <tr key={r.ownerId}>
                      <td>{r.name}</td>
                      <td>{r.aircall}</td>
                      <td>{r.hubspot}</td>
                      <td className={r.missing ? "warn" : undefined}>{r.missing}</td>
                    </tr>
                  ))}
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
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Emails sent to prospects, last {GMAIL_WINDOW_DAYS} working days</h3>
          <p className="muted small" style={{ margin: 0 }}>Emails logged in HubSpot that went to at least one address outside dextr.ai. Emails received and internal emails don&apos;t count.</p>
          <div className="table-scroll">
            <table className="num-table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Emails sent</th>
                  <th>Open deals</th>
                  <th className="left">Status</th>
                </tr>
              </thead>
              <tbody>
                {sellers.map((m) => (
                  <tr key={m.ownerId}>
                    <td>{m.name}</td>
                    <td>{m.emails}</td>
                    <td>{m.openDeals}</td>
                    <td className={m.problem ? "left warn" : "left"}>{m.problem ? "None sent: check Gmail logging" : m.openDeals === 0 && m.emails === 0 ? "No open deals" : "Looks fine"}</td>
                  </tr>
                ))}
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
      <Suspense fallback={<Loading label="Loading deals that need attention" lines={6} />}>
        <Activity />
      </Suspense>
      <Suspense fallback={<Loading label="Loading data checks" />}>
        <DataChecks />
      </Suspense>
    </>
  );
}
