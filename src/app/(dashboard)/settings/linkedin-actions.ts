"use server";

import { headers } from "next/headers";
import { refresh, updateTag } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { SYNCED } from "@/lib/data/cached";
import { loadMembers } from "@/lib/forecast/load";
import { accountOwner, LINKEDIN_ROLES, stateFor } from "@/lib/linkedin/rules";
import { applyOwnerRules, DbLinkedinStore, NotSetUpError } from "@/lib/linkedin/store";
import { createAdminClient } from "@/lib/supabase/admin";
import { UnipileClient, UnipileError } from "@/lib/unipile/client";
import { unipileConfig } from "@/lib/unipile/config";

// Admin only: Settings → LinkedIn. Accounts are mapped to a seller here, or by
// a connect link the rep opens. Saving a mapping moves the account's saved
// rows to that owner (or deletes them when unmapped), the same rule the
// backstop applies.

export type LinkedinResult = { message?: string; error?: string; link?: string };

const LINK_HOURS = 24;

async function sellerIds(): Promise<Set<number>> {
  return new Set((await loadMembers()).filter((m) => LINKEDIN_ROLES.includes(m.role)).map((m) => m.ownerId));
}

function failure(err: unknown): LinkedinResult {
  if (err instanceof NotSetUpError) return { error: err.message };
  if (err instanceof UnipileError) return { error: err.rateLimited ? "Unipile's LinkedIn limit was reached. Try again later." : err.message };
  return { error: err instanceof Error ? err.message : String(err) };
}

/** Sets (or clears) the rep a connected LinkedIn account belongs to. */
export async function setLinkedinOwner(_prev: LinkedinResult, form: FormData): Promise<LinkedinResult> {
  await requireAdmin();
  const accountId = String(form.get("accountId") ?? "");
  const raw = String(form.get("ownerId") ?? "");
  const ownerId = raw ? Number(raw) : null;
  if (!accountId) return { error: "Pick an account." };
  if (ownerId !== null && !(await sellerIds()).has(ownerId)) return { error: "Pick someone with a selling role (Team tab)." };
  try {
    const db = createAdminClient();
    const store = new DbLinkedinStore(db);
    await store.saveAccount({ account_id: accountId }, ownerId);
    const rules = await store.ownerRules();
    await applyOwnerRules(db, [accountId], (id) => accountOwner(id, rules));
  } catch (err) {
    return failure(err);
  }
  updateTag(SYNCED);
  refresh();
  return { message: ownerId === null ? "Unmapped: nothing from this account is kept." : "Saved." };
}

/** Re-reads the connected accounts from Unipile now (one request). */
export async function refreshLinkedinAccounts(): Promise<LinkedinResult> {
  await requireAdmin();
  const cfg = unipileConfig();
  if (!cfg) return { error: "LinkedIn isn't configured: set UNIPILE_API_KEY." };
  try {
    const accounts = await new UnipileClient(cfg.baseUrl, cfg.apiKey, { attempts: 1 }).linkedinAccounts();
    const store = new DbLinkedinStore(createAdminClient());
    for (const a of accounts) await store.saveAccount({ account_id: a.id, name: a.name ?? null, status: a.status ?? null, provider_user_id: a.user_id ?? null, connected_at: a.created_at ?? null });
    refresh();
    return { message: accounts.length ? `${accounts.length} LinkedIn account${accounts.length === 1 ? "" : "s"} found.` : "No LinkedIn accounts are connected in Unipile yet." };
  } catch (err) {
    return failure(err);
  }
}

/** A Unipile hosted-auth link a rep opens to connect their own LinkedIn; their account is then mapped to them. */
export async function createLinkedinConnectLink(_prev: LinkedinResult, form: FormData): Promise<LinkedinResult> {
  await requireAdmin();
  const cfg = unipileConfig();
  if (!cfg) return { error: "LinkedIn isn't configured: set UNIPILE_API_KEY." };
  const ownerId = Number(form.get("ownerId"));
  if (!(await sellerIds()).has(ownerId)) return { error: "Pick someone with a selling role (Team tab)." };
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? (host?.startsWith("localhost") ? "http" : "https");
  if (!host) return { error: "Couldn't work out this site's address." };
  try {
    const link = await new UnipileClient(cfg.baseUrl, cfg.apiKey, { attempts: 1 }).createConnectLink({
      expiresOn: new Date(Date.now() + LINK_HOURS * 3_600_000),
      redirectUri: `${proto}://${host}/settings?tab=linkedin`,
      state: stateFor(ownerId),
    });
    return { link, message: `Send this link to the rep. It works for ${LINK_HOURS} hours; their LinkedIn is then linked to them here.` };
  } catch (err) {
    return failure(err);
  }
}
