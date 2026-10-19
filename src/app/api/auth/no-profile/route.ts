import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Where requireProfile() sends someone who is signed in but has no profile:
// their login was removed while their session cookie was still valid. It
// signs them out on this browser and shows the login page with a note. It
// only signs out someone who really has no profile, so a link here can't log
// anyone else out.
export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const home = new URL("/", request.url);
  if (!data?.claims?.sub) return NextResponse.redirect(new URL("/login", request.url));

  const member = await supabase.rpc("is_member");
  // Can't tell (a database error): leave them signed in rather than log out a real member.
  if (member.error || member.data === true) return NextResponse.redirect(home);

  await supabase.auth.signOut({ scope: "local" });
  return NextResponse.redirect(new URL("/login?removed=1", request.url));
}
