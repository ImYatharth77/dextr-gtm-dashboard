import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireProfile, type Profile } from "@/lib/auth";
import { rampMonth, type Role } from "@/lib/forecast/engine";
import { loadMembers, loadSettings } from "@/lib/forecast/load";
import { monthName } from "@/lib/format";
import { lastSettingsChange, loadFunnelBaselines, loadRigorSettings } from "@/lib/settings";
import { createClient } from "@/lib/supabase/server";
import { formatPacificDateTime, pacificMonthKey, workingDaysWindowStart } from "@/lib/time/pacific";
import { AddPersonForm, ResetPasswordButton } from "./person-forms";
import { SettingsForm, type TeamRow } from "./settings-form";
import { SyncStatus } from "./sync-status";
import { Loading } from "@/components/loading";

const GMAIL_WINDOW_DAYS = 3;

async function DashboardSettings() {
  const me = await requireProfile();
  const db = await createClient();
  const now = new Date();
  const month = pacificMonthKey(now);
  const since = workingDaysWindowStart(GMAIL_WINDOW_DAYS, now).toISOString();

  const [members, forecast, funnel, rigor, owners, emails, changed] = await Promise.all([
    loadMembers(db),
    loadSettings(db),
    loadFunnelBaselines(db),
    loadRigorSettings(db),
    db.from("hubspot_owners").select("id, first_name, last_name, email, active").order("id"),
    // Counted in the database: a plain select would stop at Supabase's 1,000-row limit.
    db.rpc("emails_logged_since", { p_since: since }),
    lastSettingsChange(db),
  ]);
  if (owners.error) throw new Error(`Couldn't read HubSpot owners: ${owners.error.message}`);
  if (emails.error) throw new Error(`Couldn't count logged emails: ${emails.error.message}`);

  const emailsByOwner = new Map<number, number>();
  for (const e of (emails.data ?? []) as { owner_id: number; emails: number }[]) emailsByOwner.set(e.owner_id, e.emails);

  const memberById = new Map(members.map((m) => [m.ownerId, m]));
  const ownerById = new Map((owners.data ?? []).map((o) => [o.id as number, o]));
  const ids = [...new Set([...memberById.keys(), ...ownerById.keys()])];
  const roleOrder: Record<string, number> = { rep: 0, enterprise: 1, leadership: 2, excluded: 3, new: -1 };

  const team: TeamRow[] = ids
    .map((id) => {
      const m = memberById.get(id);
      const o = ownerById.get(id);
      const hubspotName = [o?.first_name, o?.last_name].filter(Boolean).join(" ");
      const role: Role | null = m?.role ?? null;
      const ramp = m ? rampMonth(m.rampStartMonth, month) : null;
      const n = emailsByOwner.get(id) ?? 0;
      return {
        ownerId: id,
        fullName: m?.name ?? hubspotName,
        displayName: m?.displayName ?? hubspotName.split(" ")[0] ?? "",
        email: m?.email ?? o?.email ?? null,
        role,
        rampStart: m?.rampStartMonth?.slice(0, 7) ?? "",
        rampLabel: ramp ? `Month ${Math.min(ramp, 6)}${ramp >= 6 ? "+" : ""} of 6` : role === "rep" || role === "enterprise" ? "Not started" : "",
        gmail:
          role === "excluded"
            ? null
            : n > 0
              ? { ok: true, text: `Connected (${n} in ${GMAIL_WINDOW_DAYS} working days)` }
              : { ok: false, text: `No emails in ${GMAIL_WINDOW_DAYS} working days` },
        active: o?.active ?? true,
      };
    })
    .sort((a, b) => roleOrder[a.role ?? "new"] - roleOrder[b.role ?? "new"] || a.fullName.localeCompare(b.fullName));

  return (
    <>
      <p className="muted" style={{ marginTop: -14 }}>
        {changed?.by ? `Last changed by ${changed.by}, ${formatPacificDateTime(changed.at)} PT.` : "Showing the starting values from the GTM Status sheet."}
      </p>
      <SettingsForm canEdit={me.role === "admin"} month={monthName(month)} team={team} forecast={forecast} funnel={funnel} rigor={rigor} />
    </>
  );
}

export const metadata: Metadata = { title: "Settings" };

async function Team() {
  const me = await requireProfile();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, email, full_name, display_name, role")
    .order("role")
    .order("email");

  if (error) {
    return (
      <p role="alert" className="error-text">
        Couldn&apos;t load the team: {error.message}
      </p>
    );
  }
  const people = (data ?? []) as Profile[];

  return (
    <>
      {me.role === "admin" ? (
        <div className="section card" style={{ gap: 8 }}>
          <h2>Add someone</h2>
          <p className="muted">
            Set a starting password and send it to them privately, for example on Slack. No email is sent. They
            choose their own password the first time they log in. Yatharth, Angel and Sajid become admins
            automatically; everyone else joins as a member.
          </p>
          <AddPersonForm />
        </div>
      ) : (
        <p className="muted">Only admins (Yatharth, Angel and Sajid) can add people or reset passwords.</p>
      )}

      <div className="section card">
        <h2>People with a login</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Access</th>
                {me.role === "admin" && <th>Password</th>}
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.id}>
                  <td style={{ fontWeight: 500 }}>{p.full_name || <span className="muted">Not set</span>}</td>
                  <td>{p.email}</td>
                  <td>{p.role === "admin" ? "Admin" : "Member"}</td>
                  {me.role === "admin" && (
                    <td>{p.id === me.id ? <span className="muted small">Use Change your password</span> : <ResetPasswordButton userId={p.id} email={p.email} />}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          These are dashboard logins. Roles and targets for the sales team are set in the Team table above.
        </p>
      </div>
    </>
  );
}

export default function SettingsPage() {
  return (
    <>
      <div>
        <h1>Settings</h1>
        <p className="muted">
          Everyone can view these. Only admins (Yatharth, Angel and Sajid) can change them.{" "}
          <Link href="/change-password">Change your password</Link>
        </p>
      </div>
      <Suspense fallback={<Loading label="Loading settings" lines={6} />}>
        <DashboardSettings />
      </Suspense>
      <Suspense fallback={<Loading label="Loading logins" />}>
        <Team />
      </Suspense>
      <Suspense fallback={<Loading label="Loading sync history" />}>
        <SyncStatus source="hubspot" />
      </Suspense>
      <Suspense fallback={<Loading label="Loading sync history" />}>
        <SyncStatus source="aircall" />
      </Suspense>
    </>
  );
}
