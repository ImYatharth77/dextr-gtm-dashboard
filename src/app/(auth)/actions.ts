"use server";

import { createClient as createPlainClient } from "@supabase/supabase-js";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { landingPath, sectionsFor } from "@/lib/access";
import { requireProfile } from "@/lib/auth";
import { publicEnv } from "@/lib/env";
import { newPasswordProblem } from "@/lib/password";
import { safeNext } from "@/lib/safe-next";
import { createClient } from "@/lib/supabase/server";

export type FormState = { error?: string; message?: string; email?: string };

const UNREACHABLE = "Couldn't reach the login service. Check your connection and try again.";

/** Your own first page: Company for leadership, Sales home for reps, and so on. */
async function myHome(supabase: Awaited<ReturnType<typeof createClient>>, userId: string): Promise<string> {
  const { data } = await supabase.from("profiles").select("role, sections").eq("id", userId).maybeSingle();
  return data ? landingPath(sectionsFor(data)) : "/";
}

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

function isNetworkError(error: { name?: string; status?: number } | null | undefined): boolean {
  return Boolean(error && (error.name === "AuthRetryableFetchError" || error.status === 0));
}

export async function logIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const email = field(formData, "email").trim().toLowerCase();
  const password = field(formData, "password");
  const next = safeNext(field(formData, "next"), "");

  if (!email || !password) return { error: "Enter your email and password.", email };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    if (isNetworkError(error)) return { error: UNREACHABLE, email };
    if (error.status === 429) return { error: "Too many attempts. Wait a few minutes and try again.", email };
    // Same message whether the email exists or not, so the form can't be used
    // to find out who has an account.
    return { error: "That email and password don't match.", email };
  }

  // A starting password from an admin must be changed before anything else.
  if (data.user?.user_metadata?.must_change_password) redirect("/change-password");
  // A page they were sent from wins; the bare site address means their own first section.
  redirect(next && next !== "/" ? next : await myHome(supabase, data.user.id));
}

// Changes your password, checking your current one first (the usual flow).
// Also used for the forced change after an admin sets a starting password.
export async function changePassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const me = await requireProfile();
  // Returning without refresh() crashes Next.js 16.4 in dev mode on pages that
  // read the session (see settings/actions.ts).
  refresh();
  const current = field(formData, "current");
  const password = field(formData, "password");
  const confirm = field(formData, "confirm");
  if (!current) return { error: "Enter your current password." };
  const problem = newPasswordProblem(password, confirm, current);
  if (problem) return { error: problem };

  // Check the current password with a throwaway client, so a wrong guess
  // doesn't touch the session in your browser.
  const { supabaseUrl, supabasePublishableKey } = publicEnv();
  const checker = createPlainClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: checkError } = await checker.auth.signInWithPassword({ email: me.email, password: current });
  if (checkError) {
    if (isNetworkError(checkError)) return { error: UNREACHABLE };
    if (checkError.status === 429) return { error: "Too many attempts. Wait a few minutes and try again." };
    return { error: "Your current password isn't right." };
  }
  await checker.auth.signOut({ scope: "local" });

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password, data: { must_change_password: false } });
  if (error) {
    if (isNetworkError(error)) return { error: UNREACHABLE };
    if (error.code === "same_password") return { error: "Pick a password different from your current one." };
    if (error.code === "weak_password") return { error: "That password is too easy to guess. Try a longer one." };
    return { error: `Couldn't change it: ${error.message}` };
  }
  // Get a fresh login token so the "must change password" flag is cleared now.
  await supabase.auth.refreshSession();

  redirect(landingPath(sectionsFor(me)));
}

export async function logOut(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
