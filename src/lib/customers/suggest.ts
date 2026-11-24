import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ownText, threadSubject } from "@/lib/activity/threads";
import { CS_PIPELINE } from "@/lib/data/base";
import { HubSpotClient } from "@/lib/hubspot/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { beginRun, finishRun } from "@/lib/sync/db";
import {
  checkable,
  CONTEXT_DAYS,
  customerOf,
  FOLLOW_UP_DAYS,
  MAX_ATTEMPTS,
  MODEL,
  obviouslyNotTicket,
  readVerdict,
  SCHEMA,
  SYSTEM,
  threadBefore,
  threadState,
  triagePrompt,
  WINDOW_DAYS,
  type CsEmail,
  type ThreadRow,
} from "./suggest-rules";
import { STUCK_MINUTES } from "./suggestions";
import { settleStuck, type StuckRow } from "./ticket-create";

// The suggested-tickets job, called every 15 minutes by Supabase's scheduler
// (app/api/tickets/suggest). It reads emails from customers in the CS
// Pipeline from the last week that haven't been handled, and asks Claude
// whether each raises something to act on. Those that do become a pending
// suggestion on the Customer Success pages; nothing is written to HubSpot
// here. Every email gets a row in ticket_suggestions, inserted before Claude
// is asked, so no email is checked twice. Runs take the "tickets" run lock
// (sync_runs), so they never overlap, and show on the Logs page.

/** Claude checks at most this many emails a run; the rest wait for the next run, 15 minutes later. */
const MAX_CHECKS = 20;
/** Unchecked emails read per run. Each is handled (or waits its turn), so the oldest go first and none is skipped. */
const BATCH = 200;
/** Stop starting new checks after this long (Vercel stops the function at 300 seconds). */
const BUDGET_MS = 200_000;
/** A check still "checking" after this long crashed. */
const STALE_MS = 10 * 60_000;
const DAY_MS = 86_400_000;

export type SuggestResult =
  | { status: "skipped"; reason: string }
  | { status: "success" | "partial"; checked: number; suggested: number; notTickets: number; followUps: number; failed: number; unmatched: number; waiting: number; settled: number };

type Counts = Omit<Extract<SuggestResult, { status: "success" | "partial" }>, "status">;

export async function runTicketSuggestions(opts: { now?: Date } = {}): Promise<SuggestResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is missing.");
  const db = createAdminClient();
  const runId = await beginRun(db, "tickets", "cron", null);
  if (runId === null) return { status: "skipped", reason: "A suggested-tickets run is already going." };
  const counts: Counts = { checked: 0, suggested: 0, notTickets: 0, followUps: 0, failed: 0, unmatched: 0, waiting: 0, settled: 0 };
  try {
    await suggest(db, new Anthropic({ apiKey }), opts.now ?? new Date(), counts);
    const status = counts.waiting ? "partial" : "success";
    await finishRun(db, runId, status, counts);
    return { status, ...counts };
  } catch (err) {
    await finishRun(db, runId, "failed", counts, err instanceof Error ? err.message : String(err));
    throw err;
  }
}

async function suggest(db: SupabaseClient, claude: Anthropic, now: Date, counts: Counts) {
  const deadline = Date.now() + BUDGET_MS;
  const iso = (msAgo: number) => new Date(now.getTime() - msAgo).toISOString();

  // A run that crashed mid-check leaves rows "checking": mark them failed so
  // they're retried. checked_at is when the current attempt started.
  const stale = await db.from("ticket_suggestions").update({ status: "failed", error: "Stopped while checking." }).eq("status", "checking").lt("checked_at", iso(STALE_MS));
  if (stale.error) throw new Error(`Couldn't tidy up old checks: ${stale.error.message}`);

  // Tickets whose creation got no answer from HubSpot: find them there, or free the suggestion.
  counts.settled = await settleLostTickets(db, iso(STUCK_MINUTES * 60_000));

  // The emails to handle, and the suggestions that can say what their thread already has.
  const [emailsRes, dealsRes, threadsRes] = await Promise.all([
    db.rpc("cs_customer_emails", { p_pipeline: CS_PIPELINE, p_since: iso(WINDOW_DAYS * DAY_MS), p_unchecked_only: true, p_max_attempts: MAX_ATTEMPTS, p_limit: BATCH }),
    db.from("hubspot_deals").select("id, name").eq("pipeline_id", CS_PIPELINE).eq("archived", false),
    db
      .from("ticket_suggestions")
      .select("id, deal_id, thread_key, status, email_at, subject")
      .in("status", ["checking", "pending", "creating", "created"])
      .gte("email_at", iso((WINDOW_DAYS + FOLLOW_UP_DAYS) * DAY_MS))
      .order("id")
      .limit(1000),
  ]);
  if (emailsRes.error) throw new Error(`Couldn't read customer emails: ${emailsRes.error.message}`);
  if (dealsRes.error) throw new Error(`Couldn't read CS deals: ${dealsRes.error.message}`);
  if (threadsRes.error) throw new Error(`Couldn't read suggestions: ${threadsRes.error.message}`);
  const nameOf = new Map((dealsRes.data ?? []).map((d) => [d.id as number, (d.name as string | null) ?? `Deal ${d.id}`]));
  const threads = (threadsRes.data ?? []) as ThreadRow[];
  // Each customer's recent emails, for the thread around an email: read once per run.
  const contextOf = new Map<number, Promise<CsEmail[]>>();
  const context = (dealId: number) => {
    if (!contextOf.has(dealId)) {
      contextOf.set(
        dealId,
        Promise.resolve(db.rpc("cs_customer_emails", { p_pipeline: CS_PIPELINE, p_since: iso(CONTEXT_DAYS * DAY_MS), p_deal_id: dealId, p_limit: 300 })).then((r) => {
          if (r.error) throw new Error(`Couldn't read the customer's emails: ${r.error.message}`);
          return (r.data ?? []) as CsEmail[];
        }),
      );
    }
    return contextOf.get(dealId)!;
  };

  for (const email of checkable((emailsRes.data ?? []) as CsEmail[], now)) {
    const threadKey = threadSubject(email.title);
    const base = {
      email_id: email.id,
      thread_key: threadKey,
      email_from: email.sender,
      email_subject: email.title,
      email_at: email.occurred_at,
      email_text: ownText(email.body)?.slice(0, 8000) ?? null,
    };
    const dealId = customerOf(email);
    if (dealId === null || !nameOf.has(dealId)) {
      // Recorded, so it isn't read again every run; it can still be made a ticket by hand.
      if (await insertOnce(db, { ...base, deal_id: null, status: "unmatched", reason: "It's linked to more than one customer.", checked_at: now.toISOString() })) counts.unmatched++;
      continue;
    }
    const known = threadState(threads, dealId, threadKey, email.occurred_at);
    if (known && "followUpOf" in known) {
      // The thread's suggestion is still waiting: this email adds to it, without asking Claude.
      if (await insertOnce(db, { ...base, deal_id: dealId, status: "follow_up", parent_id: known.followUpOf, checked_at: now.toISOString() })) counts.followUps++;
      continue;
    }
    if (obviouslyNotTicket(email)) {
      if (await insertOnce(db, { ...base, deal_id: dealId, status: "not_ticket", reason: "A newsletter, automated email or calendar notice.", checked_at: now.toISOString() })) counts.notTickets++;
      continue;
    }
    if (counts.checked >= MAX_CHECKS || Date.now() > deadline) {
      counts.waiting++;
      continue;
    }

    // Claim it: only the run that inserts (or re-opens) the row asks Claude.
    const claimed =
      email.suggestion_id !== null
        ? await reclaim(db, email.suggestion_id, email.attempts ?? 0, now)
        : await insertOnce(db, { ...base, deal_id: dealId, status: "checking", attempts: 1, checked_at: now.toISOString() });
    if (!claimed) continue;
    counts.checked++;
    // So a later email in this thread, in this same run, follows this one.
    const row: ThreadRow = { id: claimed, deal_id: dealId, thread_key: threadKey, status: "checking", email_at: email.occurred_at, subject: null };
    threads.push(row);

    const earlier = threadBefore(email, await context(dealId), dealId);
    const outcome = await triage(claude, { customer: nameOf.get(dealId)!, email, earlier, existingTicket: known && "ticket" in known ? known.ticket : undefined });
    const checkedAt = new Date().toISOString();
    const update =
      "error" in outcome
        ? { status: "failed", error: outcome.error, checked_at: checkedAt }
        : outcome.isTicket
          ? { status: "pending", subject: outcome.subject, description: outcome.description, priority: outcome.priority, reason: outcome.reason, error: null, checked_at: checkedAt }
          : { status: "not_ticket", priority: null, reason: outcome.reason, error: null, checked_at: checkedAt };
    // Only a row still "checking" is updated: someone may have started a ticket from this email meanwhile.
    const { error } = await db.from("ticket_suggestions").update(update).eq("id", claimed).eq("status", "checking");
    if (error) throw new Error(`Couldn't save a suggestion: ${error.message}`);
    row.status = update.status;
    row.subject = !("error" in outcome) && outcome.isTicket ? outcome.subject : null;
    if (update.status === "pending") counts.suggested++;
    else if (update.status === "not_ticket") counts.notTickets++;
    else counts.failed++;
  }
}

/** Settles up to ten tickets left "creating" before `before`. A HubSpot problem is logged and left for the next run. */
async function settleLostTickets(db: SupabaseClient, before: string): Promise<number> {
  const token = process.env.HUBSPOT_ACCESS_TOKEN?.trim();
  if (!token) return 0;
  const { data, error } = await db.from("ticket_suggestions").select("id, deal_id, email_id, subject, claimed_at").eq("status", "creating").lt("claimed_at", before).order("claimed_at").limit(10);
  if (error) throw new Error(`Couldn't read half-made tickets: ${error.message}`);
  const hs = new HubSpotClient(token);
  let settled = 0;
  for (const row of (data ?? []) as StuckRow[]) {
    try {
      await settleStuck(db, hs, row);
      settled++;
    } catch (err) {
      console.error(`Couldn't settle suggestion ${row.id}:`, err instanceof Error ? err.message : err);
    }
  }
  return settled;
}

/** Inserts the row unless the email already has one. Returns the new row's id, or null. */
async function insertOnce(db: SupabaseClient, row: Record<string, unknown>): Promise<number | null> {
  const { data, error } = await db.from("ticket_suggestions").upsert(row, { onConflict: "email_id", ignoreDuplicates: true }).select("id");
  if (error) throw new Error(`Couldn't save a suggestion: ${error.message}`);
  return (data?.[0]?.id as number | undefined) ?? null;
}

/** Re-opens a failed check for another try, unless something else got to it first. */
async function reclaim(db: SupabaseClient, id: number, attempts: number, now: Date): Promise<number | null> {
  const { data, error } = await db
    .from("ticket_suggestions")
    .update({ status: "checking", attempts: attempts + 1, checked_at: now.toISOString() })
    .eq("id", id)
    .eq("status", "failed")
    .eq("attempts", attempts)
    .select("id");
  if (error) throw new Error(`Couldn't retry a suggestion: ${error.message}`);
  return (data?.[0]?.id as number | undefined) ?? null;
}

async function triage(claude: Anthropic, o: Parameters<typeof triagePrompt>[0]) {
  try {
    const message = await claude.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      // Triage is a quick judgement; low effort keeps it fast and cheap.
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA as unknown as Record<string, unknown> } },
      // If Claude declines (a false positive on someone's email), another model answers instead.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      messages: [{ role: "user", content: triagePrompt(o) }],
    });
    return readVerdict(message);
  } catch (err) {
    return { error: `Claude couldn't be reached: ${err instanceof Error ? err.message : String(err)}` };
  }
}
