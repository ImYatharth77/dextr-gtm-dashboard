import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import { requireMember } from "@/lib/data/base";
import { cachedSetting } from "@/lib/data/cached";
import { DEFAULT_FUNNEL, DEFAULT_RIGOR } from "@/lib/settings";

// Reads the settings in lib/settings.ts from the shared cache.

async function read<T extends object>(key: string, fallback: T): Promise<T> {
  await requireMember();
  return { ...fallback, ...(((await cachedSetting(key)) ?? {}) as Partial<T>) };
}

export const loadFunnelBaselines = cache(() => read("funnel_baselines", DEFAULT_FUNNEL));
export const loadRigorSettings = cache(() => read("rigor", DEFAULT_RIGOR));

/** Who last changed any setting, and when. */
export async function lastSettingsChange(db: SupabaseClient): Promise<{ at: string; by: string | null } | null> {
  const { data, error } = await db.from("app_settings").select("updated_at, updated_by").not("key", "in", "(sales_targets,owner_merges,email_exclusions)").order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`Couldn't read when settings last changed: ${error.message}`);
  if (!data) return null;
  let by: string | null = null;
  if (data.updated_by) {
    const { data: p, error: pError } = await db.from("profiles").select("display_name, full_name, email").eq("id", data.updated_by).maybeSingle();
    if (pError) throw new Error(`Couldn't read who changed settings: ${pError.message}`);
    by = p ? p.display_name || p.full_name || p.email : null;
  }
  return { at: data.updated_at, by };
}
