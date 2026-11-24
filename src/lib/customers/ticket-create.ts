import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ownText, threadSubject } from "@/lib/activity/threads";
import { CS_PIPELINE, TICKET_PIPELINE } from "@/lib/data/base";
import { HubSpotClient, HubSpotError } from "@/lib/hubspot/client";
import { mapTicket, PROPERTIES } from "@/lib/hubspot/mappers";
import { createAdminClient } from "@/lib/supabase/admin";
import { FOLLOW_UP_DAYS } from "./suggest-rules";
import { ticketProblem, type NewTicket } from "./tickets";

// Creating a ticket on a customer's CS deal, from the New ticket form, an
// email in the timeline, or an approved suggestion. The ticket is created in
// HubSpot's Support Pipeline at its first status and linked to the deal, the
// deal's company and contacts, and the email it came from. Then it's copied
// into the dashboard so it shows now, not after the next sync.
//
// A ticket from an email (or a suggestion) first claims that email's row in
// ticket_suggestions, as "creating": two people can't make two tickets from
// one email, and the suggestion job never suggests an email that already has
// a ticket. HubSpot creates are never retried; when HubSpot's answer is lost
// the claim stays, with the name it tried, and settleStuck() later searches
// HubSpot for that ticket: found, it's marked created; not, it goes back to
// pending. So a lost answer never turns into a second ticket.
//
// The caller checks the person may (requireSection("customers")); this runs
// with the secret key.

/** gone: the suggestion was handled by someone else meanwhile, so it's no longer on screen. */
export type CreateResult = { id: number; warning?: string } | { error: string; gone?: boolean };

type Claim = { id: number; emailId: number; release: () => Promise<void> };

const DAY_MS = 86_400_000;

export async function createCustomerTicket(input: NewTicket, by: { userId: string; name: string }): Promise<CreateResult> {
  const problem = ticketProblem(input);
  if (problem) return { error: problem };
  const token = process.env.HUBSPOT_ACCESS_TOKEN?.trim();
  if (!token) return { error: "HUBSPOT_ACCESS_TOKEN is not set." };
  const db = createAdminClient();

  const [dealRes, stagesRes, ownerRes] = await Promise.all([
    db.from("hubspot_deals").select("id, pipeline_id").eq("id", input.dealId).eq("archived", false).maybeSingle(),
    db.from("hubspot_ticket_stages").select("id, display_order, is_closed").eq("pipeline_id", TICKET_PIPELINE).order("display_order"),
    input.ownerId !== null ? db.from("hubspot_owners").select("id").eq("id", input.ownerId).eq("active", true).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  for (const r of [dealRes, stagesRes, ownerRes]) if (r.error) return { error: `Couldn't read the dashboard's data: ${r.error.message}` };
  if (!dealRes.data || dealRes.data.pipeline_id !== CS_PIPELINE) return { error: "That customer isn't in the CS Pipeline any more. Refresh the page." };
  const firstStatus = (stagesRes.data ?? []).find((s) => !s.is_closed)?.id;
  if (!firstStatus) return { error: "Couldn't find the Support Pipeline's statuses. Wait for the next sync and try again." };
  if (input.ownerId !== null && !ownerRes.data) return { error: "That owner isn't a HubSpot user any more. Pick another." };

  const subject = input.subject.trim();
  const claimed =
    input.suggestionId !== null ? await claimSuggestion(db, input.suggestionId, input.dealId, subject) : input.emailId !== null ? await claimEmail(db, input.emailId, input.dealId, subject) : null;
  if (claimed && "error" in claimed) return claimed;
  const claim = claimed;

  const hs = new HubSpotClient(token);
  const dealKey = String(input.dealId);
  let companyIds: string[];
  let contactIds: string[];
  try {
    // HubSpot's own links, which may be newer than the last sync.
    const [companies, contacts] = await Promise.all([hs.associations("deals", "companies", [dealKey]), hs.associations("deals", "contacts", [dealKey])]);
    companyIds = companies.get(dealKey) ?? [];
    contactIds = contacts.get(dealKey) ?? [];
  } catch (err) {
    // Nothing was created: free the email again.
    await claim?.release();
    return { error: `Couldn't reach HubSpot: ${why(err)}. Nothing was created; try again.` };
  }

  const properties: Record<string, string> = { subject, content: input.description.trim(), hs_pipeline: TICKET_PIPELINE, hs_pipeline_stage: firstStatus };
  if (input.priority) properties.hs_ticket_priority = input.priority;
  if (input.ownerId !== null) properties.hubspot_owner_id = String(input.ownerId);
  let ticketId: string;
  try {
    ticketId = (await hs.create("tickets", properties)).id;
  } catch (err) {
    // HubSpot said no: nothing was created, so the email is free again.
    if (err instanceof HubSpotError && err.status >= 400 && err.status < 500) {
      await claim?.release();
      if (err.status === 403) return { error: "The dashboard's HubSpot key can't create tickets. Tick the tickets write permission on its private app in HubSpot." };
      return { error: `HubSpot didn't take it: ${err.message}` };
    }
    // No answer (network, timeout, HubSpot's own error): it may have been created. The claim stays, so it isn't made twice.
    return { error: `HubSpot didn't answer (${why(err)}), so the ticket may have been created. Check the deal's Tickets card in HubSpot before trying again.` };
  }

  // From here the ticket exists.
  const id = Number(ticketId);
  const emailId = claim?.emailId ?? null;
  const warnings: string[] = [];
  // Only links HubSpot has are copied into the dashboard, so the next sync never takes one away.
  const linked: { to_type: string; to_id: number }[] = [];
  try {
    await hs.associate("tickets", "deals", [[ticketId, dealKey]]);
    linked.push({ to_type: "deal", to_id: input.dealId });
  } catch (err) {
    warnings.push(`Created the ticket in HubSpot, but couldn't link it to the customer's deal (${why(err)}). Link it on the ticket in HubSpot.`);
  }
  try {
    if (companyIds.length) await hs.associate("tickets", "companies", companyIds.map((c) => [ticketId, c]));
    linked.push(...companyIds.map((c) => ({ to_type: "company", to_id: Number(c) })));
    if (contactIds.length) await hs.associate("tickets", "contacts", contactIds.map((c) => [ticketId, c]));
    linked.push(...contactIds.map((c) => ({ to_type: "contact", to_id: Number(c) })));
    if (emailId !== null) await hs.associate("tickets", "emails", [[ticketId, String(emailId)]]);
  } catch (err) {
    warnings.push(`Created the ticket, but couldn't link all of its company, contacts and email (${why(err)}).`);
  }

  // Into the dashboard now; the next sync corrects anything that differs.
  const now = new Date().toISOString();
  try {
    const [full] = await hs.batchRead("tickets", [ticketId], PROPERTIES.ticket);
    if (full) {
      const saved = await db.from("hubspot_tickets").upsert({ ...mapTicket(full), synced_at: now }, { onConflict: "id" });
      if (saved.error) throw new Error(saved.error.message);
      if (linked.length) {
        const links = await db.from("hubspot_associations").upsert(
          linked.map((l) => ({ from_type: "ticket", from_id: id, ...l })),
          { onConflict: "from_type,from_id,to_type,to_id", ignoreDuplicates: true },
        );
        if (links.error) throw new Error(links.error.message);
      }
    }
  } catch (err) {
    warnings.push(`It shows here after the next sync (${why(err)}).`);
  }

  // The claimed email is done, and so is any other suggestion waiting on the
  // same thread from around then: one ticket per conversation.
  if (claim) {
    const decided = { status: "created", ticket_id: id, decided_at: now, decided_by: by.userId, decided_by_name: by.name };
    const marks = [db.from("ticket_suggestions").update(decided).eq("id", claim.id).eq("status", "creating")];
    const { data: row } = await db.from("ticket_suggestions").select("thread_key, email_at").eq("id", claim.id).maybeSingle();
    if (row?.thread_key && row.email_at) {
      const at = Date.parse(row.email_at);
      marks.push(
        db
          .from("ticket_suggestions")
          .update(decided)
          .eq("deal_id", input.dealId)
          .eq("thread_key", row.thread_key)
          .eq("status", "pending")
          .gte("email_at", new Date(at - FOLLOW_UP_DAYS * DAY_MS).toISOString())
          .lte("email_at", new Date(at + FOLLOW_UP_DAYS * DAY_MS).toISOString()),
      );
    }
    for (const r of await Promise.all(marks)) if (r.error) warnings.push(`Couldn't mark the suggestion as done: ${r.error.message}`);
  }

  return warnings.length ? { id, warning: warnings.join(" ") } : { id };
}

const why = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Approving a suggestion: takes it from pending to creating, with the name it's created under. The email is the suggestion's own, never one sent by the browser. */
async function claimSuggestion(db: SupabaseClient, suggestionId: number, dealId: number, subject: string): Promise<Claim | { error: string; gone?: boolean }> {
  const { data, error } = await db
    .from("ticket_suggestions")
    .update({ status: "creating", claimed_at: new Date().toISOString(), subject })
    .eq("id", suggestionId)
    .eq("deal_id", dealId)
    .eq("status", "pending")
    .select("id, email_id");
  if (error) return { error: `Couldn't read the suggestion: ${error.message}` };
  const row = data?.[0];
  if (!row) return { error: "Someone else already handled this suggestion.", gone: true };
  return { id: row.id, emailId: row.email_id, release: () => setBack(db, row.id, "pending") };
}

/**
 * A ticket from an email in the timeline: the email must be this customer's.
 * Claims its row: a new one if the job hasn't seen the email, or the existing
 * one unless a ticket is already being made or was made from it.
 */
async function claimEmail(db: SupabaseClient, emailId: number, dealId: number, subject: string): Promise<Claim | { error: string }> {
  const [reachRes, emailRes] = await Promise.all([
    db.rpc("email_reaches_deal", { p_email: emailId, p_deal: dealId }),
    db.from("hubspot_activities").select("id, title, body, occurred_at, details").eq("type", "email").eq("id", emailId).eq("archived", false).maybeSingle(),
  ]);
  if (reachRes.error || emailRes.error) return { error: `Couldn't read the email: ${(reachRes.error ?? emailRes.error)!.message}` };
  if (!emailRes.data || reachRes.data !== true) return { error: "That email isn't this customer's any more. Refresh the page." };
  const email = emailRes.data;
  const claimedAt = new Date().toISOString();

  for (let attempt = 0; attempt < 2; attempt++) {
    const { data: existing, error } = await db.from("ticket_suggestions").select("id, status").eq("email_id", emailId).maybeSingle();
    if (error) return { error: `Couldn't read the email's suggestion: ${error.message}` };
    if (!existing) {
      const { data: inserted, error: insertError } = await db
        .from("ticket_suggestions")
        .upsert(
          {
            email_id: emailId,
            deal_id: dealId,
            thread_key: threadSubject(email.title),
            status: "creating",
            claimed_at: claimedAt,
            subject,
            email_from: (email.details as { from?: string } | null)?.from?.toLowerCase() ?? null,
            email_subject: email.title,
            email_at: email.occurred_at,
            email_text: ownText(email.body)?.slice(0, 8000) ?? null,
          },
          { onConflict: "email_id", ignoreDuplicates: true },
        )
        .select("id");
      if (insertError) return { error: `Couldn't save: ${insertError.message}` };
      const id = inserted?.[0]?.id as number | undefined;
      // The job inserted it a moment ago: read it again and claim that one.
      if (id === undefined) continue;
      return { id, emailId, release: () => remove(db, id) };
    }
    if (existing.status === "creating") return { error: "Someone is creating a ticket from this email right now. Refresh the page in a moment." };
    if (existing.status === "created") return { error: "A ticket was already created from this email. It's on the customer's Tickets list." };
    const prior = existing.status as string;
    const { data: taken, error: takeError } = await db
      .from("ticket_suggestions")
      .update({ status: "creating", claimed_at: claimedAt, deal_id: dealId, subject })
      .eq("id", existing.id)
      .eq("status", prior)
      .select("id");
    if (takeError) return { error: `Couldn't save: ${takeError.message}` };
    // Changed under us (the job finished checking it): look again.
    if (!taken?.length) continue;
    // Released, a suggestion Claude was still checking goes back to failed, so the job checks it again.
    return { id: existing.id, emailId, release: () => setBack(db, existing.id, prior === "checking" ? "failed" : prior) };
  }
  return { error: "This email changed while you were creating the ticket. Try again." };
}

async function setBack(db: SupabaseClient, id: number, status: string) {
  const { error } = await db.from("ticket_suggestions").update({ status, claimed_at: null }).eq("id", id).eq("status", "creating");
  if (error) console.error(`Couldn't free suggestion ${id}:`, error.message);
}

async function remove(db: SupabaseClient, id: number) {
  const { error } = await db.from("ticket_suggestions").delete().eq("id", id).eq("status", "creating");
  if (error) console.error(`Couldn't free suggestion ${id}:`, error.message);
}

/** A ticket left "creating": HubSpot didn't answer when it was made. */
export type StuckRow = { id: number; deal_id: number; email_id: number; subject: string | null; claimed_at: string | null };

/**
 * Looks in HubSpot for the ticket a lost answer may have created: the same
 * name, made since the attempt. Found, it's linked (deal and email, again:
 * that's safe), copied into the dashboard and the suggestion marked created.
 * Not found, nothing was made, so the suggestion goes back to pending.
 */
export async function settleStuck(db: SupabaseClient, hs: HubSpotClient, row: StuckRow): Promise<{ found: number | null }> {
  const back = async () => {
    const { error } = await db.from("ticket_suggestions").update({ status: "pending", claimed_at: null }).eq("id", row.id).eq("status", "creating");
    if (error) throw new Error(`Couldn't free suggestion ${row.id}: ${error.message}`);
    return { found: null };
  };
  if (!row.subject || !row.claimed_at) return back();
  // A minute's slack for the clocks.
  const candidates = await hs.findTickets(row.subject, new Date(Date.parse(row.claimed_at) - 60_000), PROPERTIES.ticket);
  if (!candidates.length) return back();
  const links = await hs.associations("tickets", "deals", candidates.map((c) => c.id));
  const ticket = candidates.find((c) => (links.get(c.id) ?? []).includes(String(row.deal_id))) ?? candidates[0];
  const id = Number(ticket.id);

  await hs.associate("tickets", "deals", [[ticket.id, String(row.deal_id)]]);
  await hs.associate("tickets", "emails", [[ticket.id, String(row.email_id)]]);
  const now = new Date().toISOString();
  const saved = await db.from("hubspot_tickets").upsert({ ...mapTicket(ticket), synced_at: now }, { onConflict: "id" });
  if (saved.error) throw new Error(`Couldn't save ticket ${id}: ${saved.error.message}`);
  const linked = await db.from("hubspot_associations").upsert({ from_type: "ticket", from_id: id, to_type: "deal", to_id: row.deal_id }, { onConflict: "from_type,from_id,to_type,to_id", ignoreDuplicates: true });
  if (linked.error) throw new Error(`Couldn't link ticket ${id}: ${linked.error.message}`);
  const done = await db.from("ticket_suggestions").update({ status: "created", ticket_id: id, decided_at: now }).eq("id", row.id).eq("status", "creating");
  if (done.error) throw new Error(`Couldn't mark suggestion ${row.id} as created: ${done.error.message}`);
  return { found: id };
}
