"use server";

import { refresh } from "next/cache";
import { requireProfile } from "@/lib/auth";
import { canViewLogs, logEvent } from "@/lib/logs";

/** Writes an info entry, to check logging works end to end. */
export async function writeTestEntry() {
  const me = await requireProfile();
  if (canViewLogs(me.email)) {
    await logEvent({ level: "info", source: "server", message: "Test entry from the Logs page", path: "/logs", userEmail: me.email });
  }
  refresh();
}
