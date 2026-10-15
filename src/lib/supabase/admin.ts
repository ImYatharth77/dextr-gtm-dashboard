import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";

// Supabase client with the secret key. It bypasses row-level security, so only
// call it from server code that has already checked the caller is an admin.
export function createAdminClient() {
  const { supabaseUrl } = publicEnv();
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!secretKey || secretKey.trim() === "") {
    throw new Error(
      "Missing environment variable SUPABASE_SECRET_KEY. Fill it in .env.local (local) or in the Vercel project settings (deployed).",
    );
  }

  return createClient(supabaseUrl, secretKey.trim(), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
