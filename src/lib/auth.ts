import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Role = "admin" | "member";

export type Profile = {
  id: string;
  email: string;
  full_name: string | null;
  display_name: string | null;
  role: Role;
};

// The logged-in user's profile. Sends them to /login if there is no valid
// session. Every Server Action calls this itself rather than trusting the page.
export async function requireProfile(): Promise<Profile> {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (!userId) redirect("/login");

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, email, full_name, display_name, role")
    .eq("id", userId)
    .single();

  if (error || !profile) {
    // Logged in, but no profile row. That means the database setup in
    // supabase/migrations hasn't been run yet.
    throw new Error(
      "Your login worked, but your profile is missing. Run the SQL in supabase/migrations in the Supabase SQL editor, then reload.",
    );
  }

  return profile as Profile;
}

export async function requireAdmin(): Promise<Profile> {
  const profile = await requireProfile();
  if (profile.role !== "admin") redirect("/");
  return profile;
}

export function shortName(profile: Pick<Profile, "display_name" | "full_name" | "email">): string {
  return profile.display_name || profile.full_name || profile.email;
}

/** True when an admin set this person's password and they haven't chosen their own yet. */
export async function mustChangePassword(): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return Boolean((data?.claims?.user_metadata as { must_change_password?: boolean } | undefined)?.must_change_password);
}
