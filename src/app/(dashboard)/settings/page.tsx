import type { Metadata } from "next";
import Link from "next/link";
import { cache, Suspense } from "react";
import { sectionNames, sectionsFor } from "@/lib/access";
import { requireProfile, type Profile } from "@/lib/auth";
import { rampMonth, type Role } from "@/lib/forecast/engine";
import { loadMembers, loadPlan, loadSettings } from "@/lib/forecast/load";
import { monthName } from "@/lib/format";
import { lastSettingsChange, loadFunnelBaselines, loadRigorSettings } from "@/lib/settings-load";
import { createClient } from "@/lib/supabase/server";
import { formatPacificDateTime, pacificMonthKey, workingDaysWindowStart } from "@/lib/time/pacific";
import { GMAIL_WINDOW_DAYS } from "@/lib/data-checks";
import { canViewLogs } from "@/lib/logs";
import { lastSyncedAt } from "@/lib/sync/status";
import { mergeRows, OWNER_MERGES_KEY } from "@/lib/sync/owner-merges";
import { AddPersonForm, DeleteLoginButton, ResetPasswordButton, RoleForm, SectionsForm } from "./person-forms";
import { RulesForm, TeamForm, type TeamRow } from "./settings-form";
import { TargetsPanel } from "./targets-panel";
import { LinkedinPanel } from "./linkedin-panel";
import { loadLinkedinSettings } from "@/lib/linkedin/load";
import { LINKEDIN_ROLES } from "@/lib/linkedin/rules";
import { SELLER_ROLES } from "@/lib/settings-form";
import { Loading } from "@/components/loading";
import { Tabs } from "@/components/tabs";

/** "Yatharth, Angel and Sajid", from whoever has the admin role now. */
function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "no one yet";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

async function SettingsTabs() {
  const me = await requireProfile();
  const logins = { id: "logins", label: "Logins", content: <Logins people={await loadPeople()} /> };
  // The team and forecast rules are Sales settings.
  if (!sectionsFor(me).includes("sales")) return <Tabs label="Settings" tabs={[logins]} />;
  const db = await createClient();
  const now = new Date();
  const month = pacificMonthKey(now);
  const since = workingDaysWindowStart(GMAIL_WINDOW_DAYS, now).toISOString();

  const [members, forecast, funnel, rigor, owners, emails, changed, plan, mergeSetting] = await Promise.all([
    loadMembers(),
    loadSettings(),
    loadFunnelBaselines(),
    loadRigorSettings(),
    db.from("hubspot_owners").select("id, first_name, last_name, email, active").order("id"),
    // Counted in the database: a plain select would stop at Supabase's 1,000-row limit.
    db.rpc("emails_logged_since", { p_since: since }),
    lastSettingsChange(db),
    loadPlan(),
    db.from("app_settings").select("value").eq("key", OWNER_MERGES_KEY).maybeSingle(),
  ]);
  if (owners.error) throw new Error(`Couldn't read HubSpot owners: ${owners.error.message}`);
  if (emails.error) throw new Error(`Couldn't count logged emails: ${emails.error.message}`);

  const emailsByOwner = new Map<number, number>();
  for (const e of (emails.data ?? []) as { owner_id: number; emails: number }[]) emailsByOwner.set(e.owner_id, e.emails);

  const memberById = new Map(members.map((m) => [m.ownerId, m]));
  const ownerById = new Map((owners.data ?? []).map((o) => [o.id as number, o]));
  const ids = [...new Set([...memberById.keys(), ...ownerById.keys()])];
  const roleOrder: Record<string, number> = { rep: 0, enterprise: 1, leadership: 2, onboarding: 3, cs: 4, excluded: 5, removed: 6, new: -1 };

  const all: TeamRow[] = ids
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
        emailCheck: m?.emailCheck ?? true,
        gmail:
          !role || !SELLER_ROLES.includes(role)
            ? null
            : m && !m.emailCheck
              ? { ok: true, text: "Not checked" }
              : n > 0
              ? { ok: true, text: `Connected (${n} sent in ${GMAIL_WINDOW_DAYS} working days)` }
              : { ok: false, text: `No emails sent in ${GMAIL_WINDOW_DAYS} working days` },
        active: o?.active ?? true,
      };
    })
    .sort((a, b) => roleOrder[a.role ?? "new"] - roleOrder[b.role ?? "new"] || a.fullName.localeCompare(b.fullName));
  const team = all.filter((t) => t.role !== "removed");
  // An old owner merged into someone's new one (lib/sync/owner-merges.ts) has no
  // records of its own; restoring it would add a second, empty copy of them.
  const mergedAway = new Set(mergeRows(mergeSetting.data?.value).map((m) => m.from_owner_id));
  const removed = all.filter((t) => t.role === "removed" && !mergedAway.has(t.ownerId)).map((t) => ({ ownerId: t.ownerId, fullName: t.fullName }));

  const canEdit = me.role === "admin";
  const linkedin = await loadLinkedinSettings(members.filter((m) => LINKEDIN_ROLES.includes(m.role)).map((m) => ({ id: m.ownerId, name: m.name })));
  const changedLine = (
    <p className="muted small">{changed?.by ? `Last changed by ${changed.by}, ${formatPacificDateTime(changed.at)} PT.` : "Showing the starting values from the GTM Status sheet."}</p>
  );
  return (
    <Tabs
      label="Settings"
      tabs={[
        { id: "team", label: "Team", content: <TeamForm canEdit={canEdit} month={monthName(month)} team={team} removed={removed} /> },
        {
          id: "targets",
          label: "Targets",
          content: (
            <TargetsPanel
              plan={plan}
              team={members.filter((m) => SELLER_ROLES.includes(m.role)).map((m) => ({ ownerId: m.ownerId, fullName: m.name }))}
              canEdit={canEdit}
              month={month}
            />
          ),
        },
        {
          id: "rules",
          label: "Forecast rules",
          content: (
            <>
              {changedLine}
              <RulesForm canEdit={canEdit} forecast={forecast} funnel={funnel} rigor={rigor} />
            </>
          ),
        },
        { id: "linkedin", label: "LinkedIn", content: <LinkedinPanel data={linkedin} canEdit={canEdit} /> },
        logins,
      ]}
    />
  );
}

export const metadata: Metadata = { title: "Settings" };

/** Everyone with a dashboard login, read once per request. */
const loadPeople = cache(async (): Promise<Profile[]> => {
  const { data, error } = await (await createClient()).from("profiles").select("id, email, full_name, display_name, role, sections").order("role").order("email");
  if (error) throw new Error(`Couldn't load the logins: ${error.message}`);
  return (data ?? []) as Profile[];
});

async function Logins({ people }: { people: Profile[] }) {
  const me = await requireProfile();
  return (
    <>
      {me.role === "admin" ? (
        <div className="section card" style={{ gap: 8 }}>
          <h2>Add someone</h2>
          <p className="muted">
            Set a starting password and send it to them privately, for example on Slack. No email is sent. They choose
            their own password the first time they log in. Admins see everything, Home included, and can change Settings and logins;
            members see only the parts you tick (GTM, Onboarding, Customer Success).
          </p>
          <AddPersonForm />
        </div>
      ) : (
        <p className="muted">Only admins can add people, reset passwords or delete logins.</p>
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
                <th>Sees</th>
                {me.role === "admin" && <th>Password</th>}
                {me.role === "admin" && <th>Delete</th>}
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.id}>
                  <td style={{ fontWeight: 500 }}>{p.full_name || <span className="muted">Not set</span>}</td>
                  <td>{p.email}</td>
                  <td>{me.role === "admin" && p.id !== me.id ? <RoleForm userId={p.id} email={p.email} role={p.role === "admin" ? "admin" : "member"} /> : p.role === "admin" ? "Admin" : "Member"}</td>
                  <td>
                    {p.role === "admin" ? (
                      <span className="muted">Everything (admin)</span>
                    ) : me.role === "admin" ? (
                      <SectionsForm userId={p.id} email={p.email} sections={sectionsFor(p)} />
                    ) : (
                      sectionNames(sectionsFor(p))
                    )}
                  </td>
                  {me.role === "admin" && (
                    <td>{p.id === me.id ? <span className="muted small">Use Change your password</span> : <ResetPasswordButton userId={p.id} email={p.email} />}</td>
                  )}
                  {me.role === "admin" && <td>{p.id === me.id ? <span className="muted small">That&apos;s you</span> : <DeleteLoginButton userId={p.id} email={p.email} />}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          These are dashboard logins. Admins see every part of the dashboard.{sectionsFor(me).includes("sales") && " Roles and targets for the sales team are set on the Team tab."}
        </p>
      </div>
    </>
  );
}

/** One line on when data last came in; the full history is on the Logs page. */
async function SyncLine() {
  let text: string;
  try {
    const [hubspot, aircall] = await Promise.all([lastSyncedAt("hubspot"), lastSyncedAt("aircall")]);
    const at = (iso: string | null) => (iso ? `${formatPacificDateTime(iso)} PT` : "not yet");
    text = `HubSpot last synced ${at(hubspot)}; Aircall ${at(aircall)}. Both sync every 15 minutes.`;
  } catch {
    text = "Couldn't read when data last synced.";
  }
  return (
    <p className="muted small">
      {text}{" "}
      {(await canViewLogs()) && <Link href="/logs#syncs">Sync history</Link>}
    </p>
  );
}

async function Intro() {
  const admins = (await loadPeople()).filter((p) => p.role === "admin").map((p) => p.display_name || p.full_name || p.email);
  return (
    <p className="muted">
      Everyone can view these. Only admins ({joinNames(admins)}) can change them. <Link href="/change-password">Change your password</Link>
    </p>
  );
}

export default function SettingsPage() {
  return (
    <div className="section" style={{ gap: 16 }}>
      <div>
        <h1>Settings</h1>
        <Suspense fallback={<p className="muted">Everyone can view these. Only admins can change them.</p>}>
          <Intro />
        </Suspense>
        <Suspense fallback={null}>
          <SyncLine />
        </Suspense>
      </div>
      <Suspense fallback={<Loading label="Loading settings" lines={6} />}>
        <SettingsTabs />
      </Suspense>
    </div>
  );
}
