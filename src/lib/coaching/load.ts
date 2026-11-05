import "server-only";
import type { Profile } from "@/lib/auth";
import { readDeals } from "@/lib/data/base";
import { createClient } from "@/lib/supabase/server";
import type { Feedback } from "./prompt";
import type { ReviewedCall } from "./transcript";

// The Coaching tab's data. Reps read their own feedback and admins read
// everyone's; the database enforces that too (20261105000000_coaching.sql).

export type CallLine = ReviewedCall & { dealName: string | null };

export type Day = {
  day: string;
  repEmail: string;
  repName: string;
  calls: CallLine[];
  feedback: Feedback | null;
  error: string | null;
};

export type CoachingView =
  | { state: "not_set_up" }
  | {
      state: "ready";
      isAdmin: boolean;
      /** Whose feedback this is; null when there's none yet. */
      rep: { email: string; name: string; isMe: boolean } | null;
      /** Admins: everyone with feedback in the last 60 days. */
      reps: { email: string; name: string }[];
      /** The rep's recent days, newest first. */
      days: string[];
      shown: Day | null;
    };

const RECENT = 60; // days of history offered
const MISSING_TABLE = new Set(["42P01", "PGRST205"]);

export async function loadCoaching(profile: Profile, want: { rep?: string; day?: string }): Promise<CoachingView> {
  const db = await createClient();
  const isAdmin = profile.role === "admin";
  const me = profile.email.toLowerCase();
  const since = new Date(Date.now() - RECENT * 86400_000).toISOString().slice(0, 10);

  // Who: yourself, or for admins whoever they picked (yourself if you have feedback, else the first rep).
  const { data: list, error } = await db
    .from("coaching_feedback")
    .select("day, rep_email, rep_name")
    .gte("day", since)
    .order("day", { ascending: false })
    .limit(2000);
  if (error) {
    if (MISSING_TABLE.has(error.code)) return { state: "not_set_up" };
    throw new Error(`Couldn't read coaching feedback: ${error.message}`);
  }
  const rows = list ?? [];
  const names = new Map<string, string>();
  for (const r of rows) if (!names.has(r.rep_email)) names.set(r.rep_email, r.rep_name || r.rep_email);
  const reps = [...names].map(([email, name]) => ({ email, name })).sort((a, b) => a.name.localeCompare(b.name));

  const picked = want.rep?.toLowerCase();
  const email = isAdmin ? (picked && names.has(picked) ? picked : names.has(me) ? me : reps[0]?.email) : me;
  if (!email || !names.has(email)) return { state: "ready", isAdmin, rep: null, reps, days: [], shown: null };

  const days = rows.filter((r) => r.rep_email === email).map((r) => r.day as string);
  const day = want.day && days.includes(want.day) ? want.day : days[0];
  const [{ data: row, error: rowError }, deals] = await Promise.all([
    db.from("coaching_feedback").select("day, rep_email, rep_name, calls, feedback, error").eq("rep_email", email).eq("day", day).maybeSingle(),
    readDeals(),
  ]);
  if (rowError) throw new Error(`Couldn't read coaching feedback: ${rowError.message}`);
  const dealNames = new Map(deals.map((d) => [d.id, d.name]));
  const shown: Day | null = row
    ? {
        day: row.day,
        repEmail: row.rep_email,
        repName: row.rep_name || row.rep_email,
        calls: ((row.calls ?? []) as ReviewedCall[]).map((c) => ({ ...c, dealName: c.dealId ? (dealNames.get(c.dealId) ?? null) : null })),
        feedback: row.feedback as Feedback | null,
        error: row.error,
      }
    : null;
  return { state: "ready", isAdmin, rep: { email, name: names.get(email) ?? email, isMe: email === me }, reps, days, shown };
}
