import "server-only";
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
  /** Still a HubSpot user; former users keep their name on old records. */
  active: boolean;
};

/**
 * Every HubSpot owner with one name each, so a person reads the same on every
 * screen. The team table in Settings wins over HubSpot's own name.
 */
export const loadOwnerDirectory = cache(async (): Promise<Map<number, Owner>> => {
  const [owners, team] = await Promise.all([readHubSpotOwners(), readTeam()]);
  const teamById = new Map(team.map((t) => [t.hubspot_owner_id, t]));
  const out = new Map<number, Owner>();
  for (const o of owners) {
    const t = teamById.get(o.id);
    const hubspotName = [o.first_name, o.last_name].filter(Boolean).join(" ");
    const name = t?.full_name || hubspotName || o.email || `Owner ${o.id}`;
    out.set(o.id, { id: o.id, name, shortName: t?.display_name || o.first_name || name, email: (t?.email ?? o.email)?.toLowerCase() ?? null, role: t?.role ?? null, userId: o.user_id, active: o.active });
  }
  // Team members HubSpot no longer lists still have a name.
  for (const t of team) {
    if (!out.has(t.hubspot_owner_id)) {
      out.set(t.hubspot_owner_id, { id: t.hubspot_owner_id, name: t.full_name, shortName: t.display_name || t.full_name, email: t.email?.toLowerCase() ?? null, role: t.role, userId: null, active: false });
    }
  }
  return out;
});

/** "Unknown owner" for deals without one, or whose owner isn't known. */
export function ownerName(directory: Map<number, Owner>, id: number | null): string {
  return (id !== null ? directory.get(id)?.name : undefined) ?? "Unknown owner";
}

/** Current HubSpot users, A to Z: who a new ticket or record can be given to. Two with the same name are told apart by email. */
export async function ownerOptions(): Promise<{ id: number; name: string }[]> {
  const active = [...(await loadOwnerDirectory()).values()].filter((o) => o.active);
  const seen = new Map<string, number>();
  for (const o of active) seen.set(o.name, (seen.get(o.name) ?? 0) + 1);
  return active
    .map((o) => ({ id: o.id, name: (seen.get(o.name) ?? 0) > 1 && o.email ? `${o.name} (${o.email})` : o.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
