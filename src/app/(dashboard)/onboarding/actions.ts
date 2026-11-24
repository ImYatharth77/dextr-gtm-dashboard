"use server";

import { refresh, updateTag } from "next/cache";
import { requireSection } from "@/lib/auth";
import { SYNCED } from "@/lib/data/cached";
import { startOnboarding } from "@/lib/delivery/start";

export type StartState = { error?: string; message?: string };

// Onboarding team or admins: create the onboarding deal for a won sales deal.
export async function startOnboardingAction(_prev: StartState, formData: FormData): Promise<StartState> {
  await requireSection("delivery");
  const field = (k: string) => (typeof formData.get(k) === "string" ? (formData.get(k) as string) : "");
  const result = await startOnboarding({ saleId: Number(field("sale_id")), ownerId: Number(field("owner_id")), name: field("name") });
  // Every return refreshes: Next.js 16.4 (dev) crashes on cookies() otherwise (see settings/actions.ts).
  refresh();
  if ("error" in result) return { error: result.error };
  // The new deal is in the dashboard's copy already: show it in this response, not on the next visit.
  updateTag(SYNCED);
  return { message: "Onboarding started. It's on the board now." };
}
