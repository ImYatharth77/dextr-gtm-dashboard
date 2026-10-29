import Anthropic from "@anthropic-ai/sdk";
import { NextResponse, type NextRequest } from "next/server";
import { runChat } from "@/lib/chat/engine";
import { chatTitle, contextBlock, MODEL, RULES, type PageContext } from "@/lib/chat/prompt";
import { sectionNames, sectionsFor } from "@/lib/access";
import { runTool, TOOL_STATUS, toolsFor } from "@/lib/chat/tools";
import { describeError, logEvent } from "@/lib/logs";
import { createClient } from "@/lib/supabase/server";
import { lastSyncedAt } from "@/lib/sync/status";
import { formatPacificDateTime, formatPacificStamp } from "@/lib/time/pacific";

// The chat panel's questions. Checks the login, saves the question to the
// person's own history, asks Claude (which looks things up with the
// dashboard's tools), streams the answer back as it's written, and saves it.
//
// The reply is a stream of JSON lines:
//   {"type":"chat","id":"…","title":"…"}   which chat this is in
//   {"type":"status","text":"Searching deals"}
//   {"type":"text","delta":"Harbor Inn is…"}
//   {"type":"done"}  or  {"type":"error","message":"…"}

export const maxDuration = 120;

const MAX_QUESTION = 2000;
// Per person: enough for real use, low enough that a stuck script can't run up the bill.
const LIMITS = [
  { minutes: 10, max: 30, message: "That's a lot of questions in a few minutes. Try again in a little while." },
  { minutes: 24 * 60, max: 300, message: "You've reached today's limit of questions. It resets over the next day." },
];
// Earlier messages sent along for follow-ups ("and last month?").
const HISTORY_SENT = 20;

export async function POST(request: NextRequest) {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return NextResponse.json({ error: "The chat isn't set up yet: ANTHROPIC_API_KEY is missing." }, { status: 503 });

  const db = await createClient();
  const { data: claims } = await db.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return NextResponse.json({ error: "Log in first." }, { status: 401 });
  const { data: me } = await db.from("profiles").select("full_name, display_name, email, role, sections").eq("id", userId).maybeSingle();
  if (!me) return NextResponse.json({ error: "Your login no longer has access." }, { status: 403 });
  // The assistant only looks things up in the sections this person sees.
  const sections = sectionsFor(me);
  if (!sections.length) return NextResponse.json({ error: "You don't have access to any part of the dashboard yet. Ask an admin." }, { status: 403 });

  let body: { chatId?: unknown; message?: unknown; page?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  const question = typeof body.message === "string" ? body.message.trim() : "";
  if (!question) return NextResponse.json({ error: "Ask a question first." }, { status: 400 });
  if (question.length > MAX_QUESTION) return NextResponse.json({ error: `Keep questions under ${MAX_QUESTION} characters.` }, { status: 400 });
  const page = readPage(body.page);

  // Rate limits, counted from this person's own saved questions.
  for (const l of LIMITS) {
    // Not a count-only (HEAD) request: that hides a missing table.
    const { count, error } = await db
      .from("chat_messages")
      .select("id", { count: "exact" })
      .eq("role", "user")
      .gte("created_at", new Date(Date.now() - l.minutes * 60_000).toISOString())
      .range(0, 0);
    if (error) return NextResponse.json({ error: missingTable(error.code) ? NOT_SET_UP : "Couldn't check your recent questions." }, { status: 503 });
    if ((count ?? 0) >= l.max) return NextResponse.json({ error: l.message }, { status: 429 });
  }

  // The chat this question belongs to: an existing one of yours, or a new one.
  let chatId = typeof body.chatId === "string" && /^[0-9a-f-]{36}$/.test(body.chatId) ? body.chatId : null;
  let title = chatTitle(question);
  let earlier: { role: "user" | "assistant"; content: string }[] = [];
  if (chatId) {
    const { data: chat } = await db.from("chat_conversations").select("id, title").eq("id", chatId).maybeSingle();
    if (!chat) return NextResponse.json({ error: "That chat isn't there any more. Start a new one." }, { status: 404 });
    title = chat.title;
    const { data: rows, error } = await db.from("chat_messages").select("role, content").eq("conversation_id", chatId).order("id", { ascending: false }).limit(HISTORY_SENT);
    if (error) return NextResponse.json({ error: "Couldn't read this chat." }, { status: 500 });
    earlier = (rows ?? []).reverse() as typeof earlier;
    // The conversation must start with a question.
    while (earlier[0]?.role === "assistant") earlier.shift();
  } else {
    const { data: chat, error } = await db.from("chat_conversations").insert({ title }).select("id").single();
    if (error || !chat) return NextResponse.json({ error: missingTable(error?.code) ? NOT_SET_UP : "Couldn't start a chat." }, { status: error && missingTable(error.code) ? 503 : 500 });
    chatId = chat.id as string;
  }
  const { error: saveError } = await db.from("chat_messages").insert({ conversation_id: chatId, role: "user", content: question });
  if (saveError) return NextResponse.json({ error: "Couldn't save your question." }, { status: 500 });

  const now = new Date();
  const userName = me.full_name || me.display_name || me.email;
  let lastSync: string | null = null;
  try {
    const times = (await Promise.all([lastSyncedAt("hubspot"), lastSyncedAt("aircall")])).filter((t): t is string => t !== null).sort();
    lastSync = times[0] ? formatPacificStamp(times[0]) : null;
  } catch {
    // Not knowing the sync time doesn't stop an answer.
  }
  const system: Anthropic.TextBlockParam[] = [
    // The rules never change, so the API can cache them between questions.
    { type: "text", text: RULES, cache_control: { type: "ephemeral" } },
    { type: "text", text: contextBlock({ userName, sections: sectionNames(sections), now: `${formatPacificDateTime(now.toISOString())}`, lastSync, page }) },
  ];
  const messages: Anthropic.MessageParam[] = [...earlier.map((m) => ({ role: m.role, content: m.content })), { role: "user", content: question }];

  const client = new Anthropic({ apiKey });
  const encoder = new TextEncoder();
  const id = chatId;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: object) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
        } catch {
          // The person closed the panel; the answer is still saved below.
        }
      };
      send({ type: "chat", id, title });
      let answer = "";
      try {
        const result = await runChat({
          client,
          model: MODEL,
          system,
          tools: toolsFor(sections),
          messages,
          runTool: (name, input) => runTool(name, input, { db, now, sections }),
          toolStatus: TOOL_STATUS,
          onEvent: (e) => {
            if (e.type === "text") answer += e.delta;
            send(e);
          },
          signal: request.signal,
        });
        answer = result.text;
        send({ type: "done" });
      } catch (err) {
        const aborted = request.signal.aborted;
        if (!aborted) {
          const { message, detail } = describeError(err);
          await logEvent({ level: "error", source: "chat", message: `Chat answer failed: ${message}`, path: page?.path ?? "/api/chat", userEmail: me.email, detail });
          send({ type: "error", message: friendlyError(err) });
        }
      } finally {
        // Save whatever was answered, even if it was cut short.
        const content = answer.trim() || (request.signal.aborted ? "(Stopped before answering.)" : "(No answer: something went wrong.)");
        await db.from("chat_messages").insert({ conversation_id: id, role: "assistant", content: content.slice(0, 20_000) });
        await db.from("chat_conversations").update({ updated_at: new Date().toISOString() }).eq("id", id);
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}

const NOT_SET_UP = "The chat isn't set up yet: run supabase/migrations/20261019020000_chat.sql in Supabase.";
/** Postgres (42P01) or Supabase's API (PGRST205) saying a table doesn't exist. */
const missingTable = (code: string | undefined) => code === "42P01" || code === "PGRST205";

function readPage(v: unknown): PageContext | null {
  if (!v || typeof v !== "object") return null;
  const p = v as { path?: unknown; dealId?: unknown; dealName?: unknown };
  if (typeof p.path !== "string" || !p.path.startsWith("/") || p.path.length > 300) return null;
  const dealId = typeof p.dealId === "number" && Number.isSafeInteger(p.dealId) ? p.dealId : null;
  const dealName = typeof p.dealName === "string" ? p.dealName.slice(0, 200) : null;
  return { path: p.path, dealId, dealName };
}

function friendlyError(err: unknown): string {
  if (err instanceof Anthropic.APIError) {
    if (err.status === 401) return "The chat's API key isn't working. An admin needs to check ANTHROPIC_API_KEY.";
    if (err.status === 429) return "The assistant is busy or over its spending limit. Try again in a minute.";
    if (err.status && err.status >= 500) return "The assistant is having trouble right now. Try again in a minute.";
  }
  return "Something went wrong answering that. Try again, or ask it another way.";
}
