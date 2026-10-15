// Reads required environment variables and fails with a message that says
// exactly which one is missing, instead of a cryptic error deep in a library.

function required(name: string, value: string | undefined): string {
  if (!value || value.trim() === "") {
    throw new Error(
      `Missing environment variable ${name}. Fill it in .env.local (local) or in the Vercel project settings (deployed).`,
    );
  }
  return value.trim();
}

// NEXT_PUBLIC_ values must be read with a literal process.env.NAME so Next.js
// can inline them into the browser bundle.
export function publicEnv() {
  return {
    supabaseUrl: required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
    supabasePublishableKey: required(
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    ),
  };
}
