import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Loading } from "@/components/loading";
import { requireProfile } from "@/lib/auth";
import { canViewLogs } from "@/lib/logs";
import { createClient } from "@/lib/supabase/server";
import type { Usage } from "@/lib/usage";
import { LogsView, type LogRow, type RunRow, type Scheduler } from "./logs-view";

export const metadata: Metadata = { title: "Logs" };

// Debugging page, for the people can_view_logs() allows. Everyone else gets a 404.
async function Logs() {
  await requireProfile();
  if (!(await canViewLogs())) notFound();
  const db = await createClient();
  const now = new Date();
  const [logs, runs, scheduler, usage, chat] = await Promise.all([
    db.from("app_logs").select("id, at, level, source, message, path, digest, user_email, detail").order("at", { ascending: false }).limit(300),
    db.from("sync_runs").select("id, source, trigger, status, started_at, finished_at, counts, error").order("started_at", { ascending: false }).limit(60),
    db.rpc("debug_scheduler"),
    db.rpc("debug_usage"),
    // Counts only: the questions themselves are private to whoever asked.
    db.rpc("chat_usage", { p_since: new Date(now.getTime() - 86_400_000).toISOString() }),
  ]);
  const chatRow = (chat.data as { questions: number; people: number }[] | null)?.[0];
  return (
    <LogsView
      logs={(logs.data ?? []) as LogRow[]}
      logsError={logs.error ? (logs.error.code === "42P01" ? "The logs table isn't set up yet. Run supabase/migrations/20261016090000_app_logs.sql in the Supabase SQL editor." : logs.error.message) : null}
      runs={(runs.data ?? []) as RunRow[]}
      scheduler={scheduler.error ? null : (scheduler.data as Scheduler)}
      schedulerError={scheduler.error?.message ?? null}
      usage={usage.error ? null : (usage.data as Usage)}
      chat={chat.error || !chatRow ? null : { questions: Number(chatRow.questions), people: Number(chatRow.people) }}
      now={now.toISOString()}
    />
  );
}

export default function LogsPage() {
  return (
    <Suspense fallback={<Loading label="Loading logs" lines={8} />}>
      <Logs />
    </Suspense>
  );
}
