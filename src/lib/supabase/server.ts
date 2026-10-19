import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { cache } from "react";
import { connection } from "next/server";
import { publicEnv } from "@/lib/env";

// Supabase client for Server Components, Server Actions and Route Handlers.
// It acts as the logged-in user, so row-level security applies. One client per
// request: the shared readers in lib/data are cached per client, so every part
// of a page reads each table once.
export const createClient = cache(async function createClient() {
  // Checking a session reads the clock (token expiry), which Cache Components
  // forbids while pre-building the per-session App Shell from cookies.
  // connection() defers everything below to the real request.
  await connection();
  const cookieStore = await cookies();
  const { supabaseUrl, supabasePublishableKey } = publicEnv();

  return createServerClient(supabaseUrl, supabasePublishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components can't set cookies. The proxy refreshes the
          // session on every request, so this is safe to ignore here.
        }
      },
    },
  });
});
