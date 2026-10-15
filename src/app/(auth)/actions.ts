"use server";

import type { EmailOtpType } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { safeNext } from "@/lib/safe-next";
import { createClient } from "@/lib/supabase/server";
import { MIN_PASSWORD_LENGTH } from "./constants";

export type FormState = { error?: string; message?: string; email?: string };

const UNREACHABLE = "Couldn't reach the login service. Check your connection and try again.";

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
  const next = safeNext(field(formData, "next"));

  if (!email || !password) return { error: "Enter your email and password.", email };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    if (isNetworkError(error)) return { error: UNREACHABLE, email };
    if (error.status === 429) return { error: "Too many attempts. Wait a few minutes and try again.", email };
    // Same message whether the email exists or not, so the form can't be used
    // to find out who has an account.
    return { error: "That email and password don't match.", email };
  }

  redirect(next);
}

export async function requestPasswordReset(_prev: FormState, formData: FormData): Promise<FormState> {
  const email = field(formData, "email").trim().toLowerCase();
  if (!email || !email.includes("@")) return { error: "Enter your email address." };

  const supabase = await createClient();
  // The link in the email comes from the "Reset password" template set up in
  // the Supabase dashboard (see SETUP.md). It points at /auth/confirm.
  const { error } = await supabase.auth.resetPasswordForEmail(email);

  if (isNetworkError(error)) return { error: UNREACHABLE };
  if (error?.status === 429) return { error: "Too many requests. Wait a few minutes and try again." };
  if (error) console.error("Password reset request failed:", error.message);

  // Same answer whether or not the account exists.
  return {
    message: "If that email has an account, a link to set a new password is on its way. It expires in 24 hours.",
  };
}

export async function setPassword(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireProfile();
  const password = field(formData, "password");
  const confirm = field(formData, "confirm");

  if (password.length < MIN_PASSWORD_LENGTH) {
    return { error: `Use at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  if (password !== confirm) return { error: "The two passwords don't match." };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    if (isNetworkError(error)) return { error: UNREACHABLE };
    if (error.code === "same_password") return { error: "Pick a password different from your current one." };
    if (error.code === "weak_password") return { error: "That password is too easy to guess. Try a longer one." };
    return { error: error.message };
  }

  redirect("/");
}

export async function logOut(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

const EMAIL_LINK_TYPES: EmailOtpType[] = ["invite", "recovery"];

// Invite and password-reset emails open /auth/confirm, which only shows a
// button. The one-time token is used here, when a person clicks it, so link
// scanners that load the page first can't use it up.
export async function confirmEmailLink(_prev: FormState, formData: FormData): Promise<FormState> {
  const tokenHash = field(formData, "token_hash");
  const type = field(formData, "type") as EmailOtpType;
  const next = safeNext(field(formData, "next"), "/set-password");

  if (!tokenHash || !EMAIL_LINK_TYPES.includes(type)) redirect("/login?error=link");

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
  if (error) {
    if (isNetworkError(error)) return { error: UNREACHABLE };
    console.error("Email link verification failed:", error.message);
    redirect("/login?error=link");
  }

  redirect(next);
}
