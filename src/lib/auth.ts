import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { landingPath, sectionsFor, type Section } from "@/lib/access";
import { createClient } from "@/lib/supabase/server";

export type Role = "admin" | "member";

export type Profile = {
  id: string;
  email: string;
  full_name: string | null;
  display_name: string | null;
  role: Role;
  /** Sections an admin ticked for this login. Use sectionsFor(), which also counts admins. */
  sections: string[];
};

// The logged-in user's profile, read once per request. Sends them to /login
// if there is no valid session. Every Server Action calls this itself rather than trusting the page.
export const requireProfile = cache(async (): Promise<Profile> => {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (!userId) redirect("/login");

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, email, full_name, display_name, role, sections")
    .eq("id", userId)
    .single();

  // No profile row: their login was removed while their session was still
  // valid. Sign them out rather than show an error page.
  if (error?.code === "PGRST116" || (!error && !profile)) redirect("/api/auth/no-profile");
  if (error) throw new Error(`Couldn't read your profile: ${error.message}`);

  return profile as Profile;
});

export async function requireAdmin(): Promise<Profile> {
  const profile = await requireProfile();
  if (profile.role !== "admin") redirect("/");
  return profile;
}

/** The sections the logged-in person sees. */
export async function mySections(): Promise<Section[]> {
  return sectionsFor(await requireProfile());
}

/** Sends the visitor to their own first page unless they see one of these sections. */
export async function requireSection(...allowed: Section[]): Promise<Profile> {
  const profile = await requireProfile();
  const sections = sectionsFor(profile);
  if (!allowed.some((s) => sections.includes(s))) redirect(landingPath(sections));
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
