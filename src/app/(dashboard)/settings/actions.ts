"use server";

import { refresh } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export type InviteState = { error?: string; message?: string };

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
  if (!EMAIL_PATTERN.test(email)) return { error: "Enter a valid email address." };
  if (fullName.length > 120) return { error: "That name is too long." };

  const admin = createAdminClient();
  // The link in the email comes from the "Invite user" template set up in the
  // Supabase dashboard (see SETUP.md). It points at /auth/confirm.
  const { data, error } = await admin.auth.admin.inviteUserByEmail(email);

  if (error) {
    if (error.code === "email_exists" || /already been registered/i.test(error.message)) {
      return { error: `${email} already has an account. They can use "Forgot your password?" on the login page.` };
    }
    if (error.status === 429 || error.code === "over_email_send_rate_limit") {
      return { error: "Supabase's email limit was hit. Wait an hour, or set up custom SMTP (see SETUP.md)." };
    }
    console.error("Invite failed:", error);
    return { error: `The invite didn't go through: ${error.message}` };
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
