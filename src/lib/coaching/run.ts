import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { TZDate } from "@date-fns/tz";
import { AircallClient } from "@/lib/aircall/client";
import { logEvent } from "@/lib/logs";
import { createAdminClient } from "@/lib/supabase/admin";
import { PACIFIC, pacificDateKey, pacificMidnight } from "@/lib/time/pacific";
import { buildRequest, MAX_CALLS, MODEL, readFeedback } from "./prompt";
import { callBlock, callStats, fetchUtterances, type ReviewedCall } from "./transcript";

// The daily coaching job, called every 15 minutes by Supabase's scheduler.
// Each call does whichever of these is needed, and nothing most of the time:
// 1. Collect: a batch sent earlier has finished, so its feedback is saved.
// 2. Prepare: on a weekday from 6 PM Pacific, if today hasn't been done,
//    read the transcripts of every rep's answered outbound calls of a minute
//    or more, and send one request per rep to Claude as a batch. Batches cost
//    half as much and usually finish within the hour.

/** Feedback is prepared from this Pacific hour on weekdays, after the calling day. */
export const RUN_FROM_HOUR = 18;
/** Calls shorter than this have no Aircall transcript. */
export const MIN_TALK_S = 60;

export type CoachingResult = { collected: string[]; prepared: string | null; note?: string };

type RunRow = { day: string; status: string; batch_id: string | null; started_at: string; counts: Record<string, unknown> };

/** The Pacific day whose feedback is due at `now`, or null (weekends, before 6 PM). */
export function dueDay(now: Date): string | null {
  const local = new TZDate(now.getTime(), PACIFIC);
  const dow = local.getDay();
  if (dow === 0 || dow === 6 || local.getHours() < RUN_FROM_HOUR) return null;
  return pacificDateKey(now);
}

export async function runCoaching(opts: { now?: Date; day?: string } = {}): Promise<CoachingResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is missing.");
  const db = createAdminClient();
  const claude = new Anthropic({ apiKey });
  const now = opts.now ?? new Date();

  const { data: open, error } = await db.from("coaching_runs").select("day, status, batch_id, started_at, counts").in("status", ["preparing", "submitted"]);
  if (error) throw new Error(`Couldn't read coaching runs: ${error.message}`);
  const collected: string[] = [];
  for (const run of (open ?? []) as RunRow[]) {
    if (run.status === "submitted" && (await collect(db, claude, run))) collected.push(run.day);
    // A run stuck preparing crashed (Vercel stops functions after 5 minutes).
    if (run.status === "preparing" && now.getTime() - Date.parse(run.started_at) > 10 * 60_000) {
      await db.from("coaching_runs").update({ status: "failed", finished_at: now.toISOString(), error: "Stopped while reading transcripts." }).eq("day", run.day).eq("status", "preparing");
    }
  }

  const day = opts.day ?? dueDay(now);
  if (!day) return { collected, prepared: null };
  const prepared = await prepare(db, claude, day, Boolean(opts.day), now);
  return { collected, prepared: prepared.started ? day : null, note: prepared.note };
}

/** Starts the day's run; false when it's already done or underway. A forced day reruns a finished one. */
async function claimDay(db: SupabaseClient, day: string, force: boolean, now: Date): Promise<boolean> {
  const fresh = { status: "preparing", batch_id: null, started_at: now.toISOString(), submitted_at: null, finished_at: null, error: null, counts: {} };
  const { error } = await db.from("coaching_runs").insert({ day, ...fresh });
  if (!error) return true;
  if (error.code !== "23505") throw new Error(`Couldn't start the coaching run: ${error.message}`);
  // Already there: only a failed run is retried, or a finished one when forced.
  const { data } = await db
    .from("coaching_runs")
    .update(fresh)
    .eq("day", day)
    .in("status", force ? ["failed", "done"] : ["failed"])
    .select("day");
  return Boolean(data?.length);
}

type CallRow = { id: number; started_at: string; talk_s: number; user_email: string; user_name: string | null };

async function prepare(db: SupabaseClient, claude: Anthropic, day: string, force: boolean, now: Date): Promise<{ started: boolean; note?: string }> {
  if (!(await claimDay(db, day, force, now))) return { started: false, note: "Already done or underway." };
  const fail = async (message: string) => {
    await db.from("coaching_runs").update({ status: "failed", finished_at: new Date().toISOString(), error: message }).eq("day", day);
    await logEvent({ level: "error", source: "coaching", message: `Call coaching for ${day} failed: ${message}`, path: "/api/coaching/run" });
  };
  try {
    const start = pacificMidnight(day);
    const end = pacificMidnight(pacificDateKey(new Date(start.getTime() + 30 * 3600_000)));
    const { data: rows, error } = await db
      .from("aircall_calls")
      .select("id, started_at, talk_s, user_email, user_name")
      .eq("direction", "outbound")
      .not("answered_at", "is", null)
      .not("user_email", "is", null)
      .gte("talk_s", MIN_TALK_S)
      .gte("started_at", start.toISOString())
      .lt("started_at", end.toISOString())
      .order("started_at");
    if (error) throw new Error(`Couldn't read the day's calls: ${error.message}`);

    const byRep = new Map<string, CallRow[]>();
    for (const c of (rows ?? []) as CallRow[]) {
      const list = byRep.get(c.user_email) ?? [];
      if (list.length < MAX_CALLS) list.push(c);
      byRep.set(c.user_email, list);
    }
    // A forced rerun replaces the day's feedback.
    if (force) await db.from("coaching_feedback").delete().eq("day", day);
    if (!byRep.size) {
      await db.from("coaching_runs").update({ status: "done", finished_at: new Date().toISOString(), counts: { reps: 0, calls: 0 } }).eq("day", day);
      return { started: true, note: "No calls to review." };
    }

    const ids = [...byRep.values()].flat().map((c) => c.id);
    const [deals, previous] = await Promise.all([dealsForCalls(db, ids), previousFocus(db, [...byRep.keys()], day)]);
    const aircall = new AircallClient(process.env.AIRCALL_API_ID ?? "", process.env.AIRCALL_API_TOKEN ?? "");
    const dayLabel = new TZDate(start.getTime(), PACIFIC).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: PACIFIC });

    const requests: Anthropic.Messages.BatchCreateParams.Request[] = [];
    const reps: Record<string, string> = {};
    const pending: Record<string, unknown>[] = [];
    let missing = 0;
    for (const [email, calls] of byRep) {
      const reviewed: ReviewedCall[] = [];
      const blocks: string[] = [];
      for (const c of calls) {
        const utterances = await fetchUtterances(aircall, c.id);
        if (!utterances?.length) {
          missing++;
          continue;
        }
        const call: ReviewedCall = { ref: reviewed.length + 1, id: c.id, startedAt: c.started_at, talkS: c.talk_s, dealId: deals.get(c.id) ?? null, ...callStats(utterances) };
        reviewed.push(call);
        blocks.push(callBlock(call, utterances));
      }
      if (!reviewed.length) continue;
      const customId = `rep-${requests.length}`;
      reps[customId] = email;
      const repName = calls[0].user_name ?? email;
      requests.push({ custom_id: customId, params: buildRequest({ repName, dayLabel, callBlocks: blocks, previousFocus: previous.get(email) ?? null }) });
      pending.push({ day, rep_email: email, rep_name: repName, calls: reviewed, model: MODEL });
    }
    const counts = { reps: requests.length, calls: pending.reduce((n, p) => n + (p.calls as unknown[]).length, 0), transcriptsMissing: missing, requests: reps };
    if (!requests.length) {
      await db.from("coaching_runs").update({ status: "done", finished_at: new Date().toISOString(), counts }).eq("day", day);
      return { started: true, note: "No transcripts to review." };
    }

    // The rows show "being prepared" on the Coaching tab until the batch is back.
    const { error: saveError } = await db.from("coaching_feedback").upsert(pending, { onConflict: "day,rep_email" });
    if (saveError) throw new Error(`Couldn't save the calls being reviewed: ${saveError.message}`);
    const batch = await claude.messages.batches.create({ requests });
    await db.from("coaching_runs").update({ status: "submitted", batch_id: batch.id, submitted_at: new Date().toISOString(), counts }).eq("day", day);
    return { started: true };
  } catch (err) {
    // Logged once here; the next scheduled call retries a failed day.
    const message = err instanceof Error ? err.message : String(err);
    await fail(message);
    return { started: false, note: `Failed: ${message}` };
  }
}

/** Saves a finished batch's feedback. False while it's still running. */
async function collect(db: SupabaseClient, claude: Anthropic, run: RunRow): Promise<boolean> {
  if (!run.batch_id) return false;
  const batch = await claude.messages.batches.retrieve(run.batch_id);
  if (batch.processing_status !== "ended") return false;

  const reps = (run.counts.requests ?? {}) as Record<string, string>;
  const { data: rows } = await db.from("coaching_feedback").select("rep_email, calls").eq("day", run.day);
  const refsFor = new Map((rows ?? []).map((r) => [r.rep_email as string, new Set((r.calls as ReviewedCall[]).map((c) => c.ref))]));
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let failed = 0;
  for await (const item of await claude.messages.batches.results(run.batch_id)) {
    const email = reps[item.custom_id];
    if (!email) continue;
    let update: Record<string, unknown>;
    if (item.result.type === "succeeded") {
      const message = item.result.message;
      const u = message.usage;
      usage.input += u.input_tokens;
      usage.output += u.output_tokens;
      usage.cacheRead += u.cache_read_input_tokens ?? 0;
      usage.cacheWrite += u.cache_creation_input_tokens ?? 0;
      const read = readFeedback(message, refsFor.get(email) ?? new Set());
      update = { ...("feedback" in read ? { feedback: read.feedback, error: null } : { feedback: null, error: read.error }), usage: u };
    } else {
      update = { feedback: null, error: item.result.type === "errored" ? "Claude couldn't review these calls." : "The review timed out." };
    }
    if (update.feedback === null) failed++;
    await db.from("coaching_feedback").update(update).eq("day", run.day).eq("rep_email", email);
  }
  await db
    .from("coaching_runs")
    .update({ status: "done", finished_at: new Date().toISOString(), counts: { ...run.counts, usage, failed } })
    .eq("day", run.day);
  if (failed) await logEvent({ level: "warn", source: "coaching", message: `Call coaching for ${run.day}: ${failed} rep(s) got no feedback`, path: "/api/coaching/run", detail: { batch: run.batch_id } });
  return true;
}

/**
 * The deal each call belongs to, when the dashboard knows: Aircall's own
 * match, or the deal HubSpot logged the same call on.
 */
async function dealsForCalls(db: SupabaseClient, ids: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const { data: matches } = await db.from("aircall_call_matches").select("call_id, deal_id, hubspot_call_id").in("call_id", ids);
  const viaHubSpot = new Map<number, number>();
  for (const m of matches ?? []) {
    if (m.deal_id) out.set(m.call_id, m.deal_id);
    else if (m.hubspot_call_id) viaHubSpot.set(m.hubspot_call_id, m.call_id);
  }
  if (viaHubSpot.size) {
    const { data: links } = await db.from("hubspot_associations").select("from_id, to_id").eq("from_type", "call").eq("to_type", "deal").in("from_id", [...viaHubSpot.keys()]);
    for (const l of links ?? []) {
      const callId = viaHubSpot.get(l.from_id);
      if (callId && !out.has(callId)) out.set(callId, l.to_id);
    }
  }
  return out;
}

/** Each rep's focus from their latest earlier feedback, within the last 30 days. */
async function previousFocus(db: SupabaseClient, emails: string[], day: string): Promise<Map<string, string>> {
  const since = pacificDateKey(new Date(pacificMidnight(day).getTime() - 30 * 86400_000));
  const { data } = await db
    .from("coaching_feedback")
    .select("rep_email, day, feedback")
    .in("rep_email", emails)
    .lt("day", day)
    .gte("day", since)
    .not("feedback", "is", null)
    .order("day", { ascending: false });
  const out = new Map<string, string>();
  for (const r of data ?? []) {
    const focus = (r.feedback as { focus?: string } | null)?.focus;
    if (focus && !out.has(r.rep_email)) out.set(r.rep_email, focus);
  }
  return out;
}
