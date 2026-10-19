import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// One of your chats: its messages, or deleting it. Row-level security means
// someone else's chat looks the same as one that doesn't exist.

const UUID = /^[0-9a-f-]{36}$/;

async function ownChat(id: string) {
  if (!UUID.test(id)) return { db: null, error: NextResponse.json({ error: "Unknown chat." }, { status: 404 }) };
  const db = await createClient();
  const { data: claims } = await db.auth.getClaims();
  if (!claims?.claims?.sub) return { db: null, error: NextResponse.json({ error: "Log in first." }, { status: 401 }) };
  return { db, error: null };
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, error } = await ownChat(id);
  if (!db) return error;
  const [chat, messages] = await Promise.all([
    db.from("chat_conversations").select("id, title").eq("id", id).maybeSingle(),
    db.from("chat_messages").select("id, role, content, created_at").eq("conversation_id", id).order("id"),
  ]);
  if (chat.error || messages.error) return NextResponse.json({ error: "Couldn't load that chat." }, { status: 500 });
  if (!chat.data) return NextResponse.json({ error: "That chat isn't there any more." }, { status: 404 });
  return NextResponse.json({ chat: chat.data, messages: messages.data ?? [] }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, error } = await ownChat(id);
  if (!db) return error;
  const { data, error: delError } = await db.from("chat_conversations").delete().eq("id", id).select("id");
  if (delError) return NextResponse.json({ error: "Couldn't delete that chat." }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: "That chat isn't there any more." }, { status: 404 });
  return new NextResponse(null, { status: 204 });
}
