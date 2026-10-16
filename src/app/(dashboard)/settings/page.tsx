import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireProfile, type Profile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { InviteForm } from "./invite-form";
import { SyncStatus } from "./sync-status";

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
        <div className="section" style={{ gap: 8 }}>
          <h2>Invite someone</h2>
          <p className="muted">
            They get an email with a link to set their password. Yatharth, Angel and Sajid become admins
            automatically. Everyone else joins as a member.
          </p>
          <InviteForm />
        </div>
      ) : (
        <p className="muted">Only admins (Yatharth, Angel and Sajid) can invite people.</p>
      )}

      <div className="section">
        <h2>People with a login</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Access</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.id}>
                  <td style={{ fontWeight: 500 }}>{p.full_name || <span className="muted">Not set</span>}</td>
                  <td>{p.email}</td>
                  <td>{p.role === "admin" ? "Admin" : "Member"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          Roles, start dates, targets and stage settings arrive in later phases. Names will come from HubSpot once it
          is connected.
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
          Everyone can view these. Only admins can change them. <Link href="/set-password">Change your password</Link>
        </p>
      </div>
      <Suspense fallback={<p className="muted">Loading team…</p>}>
        <Team />
      </Suspense>
      <Suspense fallback={<p className="muted">Loading sync history…</p>}>
        <SyncStatus source="hubspot" />
      </Suspense>
      <Suspense fallback={<p className="muted">Loading sync history…</p>}>
        <SyncStatus source="aircall" />
      </Suspense>
    </>
  );
}
