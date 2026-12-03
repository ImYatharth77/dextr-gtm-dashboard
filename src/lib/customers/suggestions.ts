import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { must } from "@/lib/data/base";
import type { Priority } from "./tickets";

// Suggested tickets waiting for a decision (lib/customers/suggest.ts makes
// them), read as the logged-in person: Customer Success only (row-level
// security), so anyone else simply sees none. Also any ticket left half-made
// ("creating" for over STUCK_MINUTES: HubSpot didn't answer), for someone to
// check in HubSpot and settle.

/** A ticket still being created after this long had no answer from HubSpot. */
export const STUCK_MINUTES = 5;
/** Suggestions listed at most; the count still says how many there are. */
export const MAX_LISTED = 200;

export type Suggestion = {
  id: number;
  dealId: number;
  emailId: number;
  emailFrom: string | null;
  emailSubject: string | null;
  emailAt: string | null;
  emailText: string | null;
  subject: string;
  description: string;
  priority: Priority | null;
  reason: string | null;
  /** Later emails in the same thread since it was suggested. */
  followUps: number;
  /** Creating it got no answer from HubSpot: it may or may not be there. */
  stuck: boolean;
};

type Row = {
  id: number;
  deal_id: number;
  email_id: number;
  email_from: string | null;
  email_subject: string | null;
  email_at: string | null;
  email_text: string | null;
  subject: string | null;
  description: string | null;
  priority: Priority | null;
  reason: string | null;
  status: string;
  claimed_at: string | null;
};

/** Pending suggestions, newest email first (the newest MAX_LISTED), and how many there are: every customer's, one deal's, or a set of deals' (a Customer Success segment). */
export async function loadSuggestions(db: SupabaseClient, dealId?: number | number[], now: Date = new Date()): Promise<{ items: Suggestion[]; total: number }> {
  if (Array.isArray(dealId) && dealId.length === 0) return { items: [], total: 0 };
  const stuckBefore = new Date(now.getTime() - STUCK_MINUTES * 60_000).toISOString();
  const waiting = `status.eq.pending,and(status.eq.creating,claimed_at.lt.${stuckBefore})`;
  let q = db.from("ticket_suggestions").select("id, deal_id, email_id, email_from, email_subject, email_at, email_text, subject, description, priority, reason, status, claimed_at", { count: "exact" }).or(waiting);
  if (Array.isArray(dealId)) q = q.in("deal_id", dealId);
  else if (dealId !== undefined) q = q.eq("deal_id", dealId);
  const res = await q.order("email_at", { ascending: false }).order("id", { ascending: false }).limit(MAX_LISTED);
  const rows = must(res, "suggested tickets") as Row[];
  const total = res.count ?? rows.length;
  if (!rows.length) return { items: [], total };
  const follow = must(await db.from("ticket_suggestions").select("parent_id").eq("status", "follow_up").in("parent_id", rows.map((r) => r.id)), "follow-up emails") as { parent_id: number }[];
  const followUps = new Map<number, number>();
  for (const f of follow) followUps.set(f.parent_id, (followUps.get(f.parent_id) ?? 0) + 1);
  const items = rows.map((r) => ({
    id: r.id,
    dealId: r.deal_id,
    emailId: r.email_id,
    emailFrom: r.email_from,
    emailSubject: r.email_subject,
    emailAt: r.email_at,
    emailText: r.email_text,
    subject: r.subject ?? r.email_subject ?? "",
    description: r.description ?? "",
    priority: r.priority,
    reason: r.reason,
    followUps: followUps.get(r.id) ?? 0,
    stuck: r.status === "creating",
  }));
  return { items, total };
}
