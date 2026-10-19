import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import { readHubSpotOwners, readTeam } from "@/lib/data/base";
import type { Role } from "@/lib/forecast/engine";

export type Owner = {
  id: number;
  /** The name shown in lists, tables and filters: the full name. */
  name: string;
  /** For tight spots and sentences ("Raghu has open deals…"). */
  shortName: string;
  email: string | null;
  /** From Settings' team table; null for owners who aren't on it. */
  role: Role | null;
  /** HubSpot user id, which stage changes are recorded against. */
  userId: number | null;
};

/**
 * Every HubSpot owner with one name each, so a person reads the same on every
 * screen. The team table in Settings wins over HubSpot's own name.
 */
export const loadOwnerDirectory = cache(async (db: SupabaseClient): Promise<Map<number, Owner>> => {
  const [owners, team] = await Promise.all([readHubSpotOwners(db), readTeam(db)]);
  const teamById = new Map(team.map((t) => [t.hubspot_owner_id, t]));
  const out = new Map<number, Owner>();
  for (const o of owners) {
    const t = teamById.get(o.id);
    const hubspotName = [o.first_name, o.last_name].filter(Boolean).join(" ");
    const name = t?.full_name || hubspotName || o.email || `Owner ${o.id}`;
    out.set(o.id, { id: o.id, name, shortName: t?.display_name || o.first_name || name, email: (t?.email ?? o.email)?.toLowerCase() ?? null, role: t?.role ?? null, userId: o.user_id });
  }
  // Team members HubSpot no longer lists still have a name.
  for (const t of team) {
    if (!out.has(t.hubspot_owner_id)) {
      out.set(t.hubspot_owner_id, { id: t.hubspot_owner_id, name: t.full_name, shortName: t.display_name || t.full_name, email: t.email?.toLowerCase() ?? null, role: t.role, userId: null });
    }
  }
  return out;
});

/** "Unknown owner" for deals without one, or whose owner isn't known. */
export function ownerName(directory: Map<number, Owner>, id: number | null): string {
  return (id !== null ? directory.get(id)?.name : undefined) ?? "Unknown owner";
}
