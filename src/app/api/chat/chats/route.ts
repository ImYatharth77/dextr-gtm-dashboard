import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Your recent chats for the panel's history list, newest first. Row-level
// security limits this to your own.
export async function GET() {
  const db = await createClient();
  const { data: claims } = await db.auth.getClaims();
  if (!claims?.claims?.sub) return NextResponse.json({ error: "Log in first." }, { status: 401 });
  const { data, error } = await db.from("chat_conversations").select("id, title, updated_at").order("updated_at", { ascending: false }).limit(50);
  if (error) return NextResponse.json({ error: "Couldn't load your chats." }, { status: 500 });
  return NextResponse.json({ chats: data ?? [] }, { headers: { "Cache-Control": "no-store" } });
}
