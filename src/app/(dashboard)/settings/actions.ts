"use server";

import { refresh } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { parseSettingsForm } from "@/lib/settings-form";

export type InviteState = { error?: string; message?: string };
export type SaveState = { errors?: string[]; message?: string };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

// Admin only: creates a login and emails the person a link to set a password.
export async function invitePerson(_prev: InviteState, formData: FormData): Promise<InviteState> {
  await requireAdmin();

  const email = field(formData, "email").toLowerCase();
  const fullName = field(formData, "full_name");
  if (!EMAIL_PATTERN.test(email)) return inviteFailed("Enter a valid email address.");
  if (fullName.length > 120) return inviteFailed("That name is too long.");

  const admin = createAdminClient();
  // The link in the email comes from the "Invite user" template set up in the
  // Supabase dashboard (see SETUP.md). It points at /auth/confirm.
  const { data, error } = await admin.auth.admin.inviteUserByEmail(email);

  if (error) {
    if (error.code === "email_exists" || /already been registered/i.test(error.message)) {
      return inviteFailed(`${email} already has an account. They can use "Forgot your password?" on the login page.`);
    }
    if (error.status === 429 || error.code === "over_email_send_rate_limit") {
      return inviteFailed("Supabase's email limit was hit. Wait an hour, or set up custom SMTP (see SETUP.md).");
    }
    console.error("Invite failed:", error);
    return inviteFailed(`The invite didn't go through: ${error.message}`);
  }

  if (fullName && data.user) {
    const { error: nameError } = await admin
      .from("profiles")
      .update({ full_name: fullName, display_name: fullName.split(/\s+/)[0], updated_at: new Date().toISOString() })
      .eq("id", data.user.id);
    if (nameError) console.error("Saving the invitee's name failed:", nameError);
  }

  refresh();
  return { message: `Invite sent to ${email}. The link in the email expires in 24 hours.` };
}

// Admin only: saves the Settings form. Writes go through the admin's own
// login, so the database's admin-only rules apply as well as this check.
export async function saveSettings(_prev: SaveState, formData: FormData): Promise<SaveState> {
  const me = await requireAdmin();
  const fields: Record<string, string> = {};
  for (const [k, v] of formData.entries()) if (typeof v === "string") fields[k] = v;

  // Every return calls refresh(). Without it, Next.js 16.4 (dev mode) renders
  // the page while still in the action phase and crashes on cookies() with
  // "does not match either `cookies` or `mutableCookies`". Refreshing also
  // keeps what the page shows in step with the database.
  const parsed = parseSettingsForm(fields);
  if (!parsed.ok) return failed(parsed.errors);
  const { forecast, funnel, rigor, team } = parsed.value;

  const db = await createClient();
  const now = new Date().toISOString();
  for (const [key, value] of [
    ["forecast", forecast],
    ["funnel_baselines", funnel],
    ["rigor", rigor],
  ] as const) {
    const { data, error } = await db.from("app_settings").update({ value, updated_by: me.id, updated_at: now }).eq("key", key).select("key");
    if (error || !data?.length) return failed([`Couldn't save ${key.replace("_", " ")} settings${error ? `: ${error.message}` : "."}`]);
  }

  if (team.length) {
    const rows = team.map((t) => ({
      hubspot_owner_id: t.ownerId,
      full_name: t.fullName,
      display_name: t.displayName,
      // Every row carries every column: in a multi-row upsert a missing key
      // would be written as null and wipe the existing value.
      email: t.email,
      role: t.role,
      ramp_start_month: t.rampStartMonth,
      updated_by: me.id,
      updated_at: now,
    }));
    const { error } = await db.from("team_members").upsert(rows, { onConflict: "hubspot_owner_id" });
    if (error) return failed([`Couldn't save the team: ${error.message}`]);
  }

  refresh();
  return { message: "Saved. The forecast and leaderboards use the new settings straight away." };
}

function failed(errors: string[]): SaveState {
  refresh();
  return { errors };
}

// See the note in saveSettings: returning without refresh() crashes dev mode.
function inviteFailed(error: string): InviteState {
  refresh();
  return { error };
}
