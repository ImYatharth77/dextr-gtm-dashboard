"use server";

import { refresh, updateTag } from "next/cache";
import { parseSections, sectionNames } from "@/lib/access";
import { requireAdmin } from "@/lib/auth";
import { SETTINGS } from "@/lib/data/cached";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { newPasswordProblem } from "@/lib/password";
import type { ForecastSettings } from "@/lib/forecast/engine";
import type { FunnelBaselines, RigorSettings } from "@/lib/settings";
import { parseSettingsScope, type SettingsScope } from "@/lib/settings-form";

export type InviteState = { error?: string; message?: string };
export type SaveState = { errors?: string[]; message?: string };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

// Admin only: creates a login with a starting password. No email is sent:
// the admin shares the password privately, and the person must choose their
// own the first time they log in.
export async function addPerson(_prev: InviteState, formData: FormData): Promise<InviteState> {
  await requireAdmin();

  const email = field(formData, "email").toLowerCase();
  const fullName = field(formData, "full_name");
  const password = typeof formData.get("password") === "string" ? (formData.get("password") as string) : "";
  if (!EMAIL_PATTERN.test(email)) return inviteFailed("Enter a valid email address.");
  if (fullName.length > 120) return inviteFailed("That name is too long.");
  const problem = newPasswordProblem(password, password);
  if (problem) return inviteFailed(`Starting password: ${problem}`);
  // Admins see everything and can change Settings; members see what's ticked.
  const role = formData.get("admin") === "1" ? "admin" : "member";
  const sections = role === "admin" ? [] : parseSections(formData.getAll("sections"));
  if (role === "member" && !sections.length) return inviteFailed("Tick at least one part of the dashboard they should see, or make them an admin.");

  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { must_change_password: true },
  });
  if (error) {
    if (error.code === "email_exists" || /already been registered/i.test(error.message)) {
      return inviteFailed(`${email} already has a login. Use Reset password next to their name instead.`);
    }
    if (error.code === "weak_password") return inviteFailed("Supabase says that password is too weak. Try Generate.");
    console.error("Adding a person failed:", error);
    return inviteFailed(`Couldn't add them: ${error.message}`);
  }

  // The database made their profile when the login was created; add what they see and their name.
  const { error: profileError } = await admin
    .from("profiles")
    .update({ role, sections, ...(fullName ? { full_name: fullName, display_name: fullName.split(/\s+/)[0] } : {}), updated_at: new Date().toISOString() })
    .eq("id", data.user.id);
  if (profileError) {
    console.error("Saving the new person's profile failed:", profileError);
    refresh();
    return { error: `Added ${email}, but couldn't save what they see: ${profileError.message}. Tick it next to their name below.` };
  }

  refresh();
  return { message: `Added ${email}${role === "admin" ? " as an admin" : ""}. Send them the starting password privately (not by email). They'll choose their own when they first log in.` };
}

// Admin only: which sections a member sees. Admins always see everything, so
// their rows have no checkboxes. Saved with the secret key, like names.
export async function setSections(_prev: InviteState, formData: FormData): Promise<InviteState> {
  await requireAdmin();
  const userId = field(formData, "user_id");
  if (!/^[0-9a-f-]{36}$/.test(userId)) return inviteFailed("Unknown person.");
  const sections = parseSections(formData.getAll("sections"));

  const { data, error } = await createAdminClient()
    .from("profiles")
    .update({ sections, updated_at: new Date().toISOString() })
    .eq("id", userId)
    .neq("role", "admin")
    .select("email");
  if (error) return inviteFailed(`Couldn't save: ${error.message}`);
  if (!data?.length) return inviteFailed("Couldn't find that member. Admins always see everything.");
  refresh();
  return { message: sections.length ? `Saved. ${data[0].email} sees ${sectionNames(sections)}.` : `Saved. ${data[0].email} sees nothing until you tick something.` };
}

// Admin only: makes someone an admin (sees everything, can change Settings
// and logins) or a member (sees only what's ticked). Not your own: that
// could leave nobody able to change it back.
export async function setRole(_prev: InviteState, formData: FormData): Promise<InviteState> {
  const me = await requireAdmin();
  const userId = field(formData, "user_id");
  const role = field(formData, "role");
  if (!/^[0-9a-f-]{36}$/.test(userId)) return inviteFailed("Unknown person.");
  if (role !== "admin" && role !== "member") return inviteFailed("Unknown access level.");
  if (userId === me.id) return inviteFailed("You can't change your own access. Ask another admin.");

  const { data, error } = await createAdminClient().from("profiles").update({ role, updated_at: new Date().toISOString() }).eq("id", userId).select("email, sections");
  if (error) return inviteFailed(`Couldn't save: ${error.message}`);
  if (!data?.length) return inviteFailed("Couldn't find that person.");
  refresh();
  if (role === "admin") return { message: `${data[0].email} is now an admin: they see everything and can change Settings.` };
  const sees = parseSections(data[0].sections ?? []);
  return { message: `${data[0].email} is now a member${sees.length ? ` and sees ${sectionNames(sees)}` : ". Tick what they should see"}.` };
}

// Admin only: sets a new starting password for someone who forgot theirs.
// They must choose their own again at their next login.
export async function resetPassword(_prev: InviteState, formData: FormData): Promise<InviteState> {
  const me = await requireAdmin();
  const userId = field(formData, "user_id");
  const password = typeof formData.get("password") === "string" ? (formData.get("password") as string) : "";
  if (!/^[0-9a-f-]{36}$/.test(userId)) return inviteFailed("Unknown person.");
  if (userId === me.id) return inviteFailed("Change your own password with Change your password at the top of Settings.");
  const problem = newPasswordProblem(password, password);
  if (problem) return inviteFailed(`New password: ${problem}`);

  const admin = createAdminClient();
  const { data: existing, error: readError } = await admin.auth.admin.getUserById(userId);
  // Without their current details, the reset would wipe the rest of their profile settings.
  if (readError || !existing.user) return inviteFailed(`Couldn't find that login: ${readError?.message ?? "not found"}`);
  const { error } = await admin.auth.admin.updateUserById(userId, {
    password,
    user_metadata: { ...(existing.user?.user_metadata ?? {}), must_change_password: true },
  });
  if (error) {
    if (error.code === "weak_password") return inviteFailed("Supabase says that password is too weak. Try Generate.");
    return inviteFailed(`Couldn't reset it: ${error.message}`);
  }
  refresh();
  return { message: `Password reset for ${existing.user?.email ?? "them"}. Send it to them privately; they'll choose their own at their next login.` };
}

// Admin only: deletes someone's login for good. Their profile and chat
// history go with it; anything they changed keeps the change but loses their
// name. Not your own: that could leave nobody able to manage logins.
export async function deleteLogin(_prev: InviteState, formData: FormData): Promise<InviteState> {
  const me = await requireAdmin();
  const userId = field(formData, "user_id");
  if (!/^[0-9a-f-]{36}$/.test(userId)) return inviteFailed("Unknown person.");
  if (userId === me.id) return inviteFailed("You can't delete your own login. Ask another admin.");

  const admin = createAdminClient();
  const { data: existing, error: readError } = await admin.auth.admin.getUserById(userId);
  if (readError || !existing.user) return inviteFailed(`Couldn't find that login: ${readError?.message ?? "not found"}`);
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) return inviteFailed(`Couldn't delete it: ${error.message}`);
  refresh();
  return { message: `Deleted ${existing.user.email ?? "the login"}. They're logged out and can't log in again.` };
}

// Admin only: takes someone off Settings → Team and every leaderboard
// (role "removed"), or brings them back as "Not on dashboard". Written with
// the admin's own login, so the database's admin-only rule applies too.
export async function setTeamRemoved(ownerId: number, removed: boolean): Promise<InviteState> {
  const me = await requireAdmin();
  if (!Number.isSafeInteger(ownerId) || ownerId <= 0) return teamFailed("Unknown person.");
  const db = await createClient();
  const now = new Date().toISOString();
  const { data: existing, error: readError } = await db.from("team_members").select("full_name").eq("hubspot_owner_id", ownerId).maybeSingle();
  if (readError) return teamFailed(`Couldn't read the team: ${readError.message}`);

  let name = (existing?.full_name as string | undefined) ?? "them";
  let error;
  if (existing) {
    ({ error } = await db
      .from("team_members")
      .update({ role: removed ? "removed" : "excluded", ramp_start_month: null, updated_by: me.id, updated_at: now })
      .eq("hubspot_owner_id", ownerId));
  } else {
    // Someone new from HubSpot with no role yet: add them, already removed.
    const { data: owner } = await db.from("hubspot_owners").select("first_name, last_name, email").eq("id", ownerId).maybeSingle();
    if (!owner) return teamFailed("Couldn't find that person in HubSpot.");
    name = [owner.first_name, owner.last_name].filter(Boolean).join(" ") || owner.email || `Owner ${ownerId}`;
    ({ error } = await db.from("team_members").insert({
      hubspot_owner_id: ownerId,
      full_name: name,
      display_name: name.split(/\s+/)[0],
      email: owner.email?.toLowerCase() ?? null,
      role: removed ? "removed" : "excluded",
      updated_by: me.id,
      updated_at: now,
    }));
  }
  if (error) return teamFailed(`Couldn't save: ${error.message}`);
  updateTag(SETTINGS);
  refresh();
  return { message: removed ? `Removed ${name}. Their deals still count in the company total.` : `Restored ${name} as "Not on dashboard". Pick their role and save.` };
}

function teamFailed(error: string): InviteState {
  refresh(); // see saveSettings
  return { error };
}

// Admin only: saves one tab of Settings (the team list, or the forecast
// rules). Writes go through the admin's own login, so the database's
// admin-only rules apply as well as this check.
export async function saveSettings(_prev: SaveState, formData: FormData): Promise<SaveState> {
  await requireAdmin();
  const fields: Record<string, string> = {};
  for (const [k, v] of formData.entries()) if (typeof v === "string") fields[k] = v;
  const scope: SettingsScope = fields.scope === "team" ? "team" : fields.scope === "rules" ? "rules" : "all";

  // Every return calls refresh(). Without it, Next.js 16.4 (dev mode) renders
  // the page while still in the action phase and crashes on cookies() with
  // "does not match either `cookies` or `mutableCookies`". Refreshing also
  // keeps what the page shows in step with the database.
  const parsed = parseSettingsScope(fields, scope);
  if (!parsed.ok) return failed(parsed.errors);
  const { team } = parsed.value;

  const db = await createClient();
  // Saving the team re-sends the rules as they are now, and saving the rules
  // sends no team changes, so the other tab is left as it was.
  // Read straight from the database, not the cache, so nothing saved a moment ago is overwritten.
  let { forecast, funnel, rigor } = parsed.value;
  if (!forecast || !funnel || !rigor) {
    const { data: rows, error: readError } = await db.from("app_settings").select("key, value").in("key", ["forecast", "funnel_baselines", "rigor"]);
    const saved = new Map((rows ?? []).map((r) => [r.key as string, r.value]));
    if (readError || saved.size !== 3) return failed([`Couldn't read the current settings${readError ? `: ${readError.message}` : ""}. Nothing was changed.`]);
    forecast = saved.get("forecast") as ForecastSettings;
    funnel = saved.get("funnel_baselines") as FunnelBaselines;
    rigor = saved.get("rigor") as RigorSettings;
  }

  // One database transaction: everything is saved, or nothing is.
  const { error } = await db.rpc("save_settings", {
    p_forecast: forecast,
    p_funnel: funnel,
    p_rigor: rigor,
    p_team: (team ?? []).map((t) => ({
      hubspot_owner_id: t.ownerId,
      full_name: t.fullName,
      display_name: t.displayName,
      email: t.email,
      role: t.role,
      ramp_start_month: t.rampStartMonth,
      email_check: t.emailCheck,
    })),
  });
  if (error) return failed([`Couldn't save: ${error.message}. Nothing was changed.`]);

  // Every screen reads settings and the team from the cache: clear it so the change shows now.
  updateTag(SETTINGS);
  refresh();
  return { message: scope === "team" ? "Team saved. Leaderboards and targets use it straight away." : "Saved. The forecast and warnings use the new rules straight away." };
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
