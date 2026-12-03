// Turns HubSpot records (every value a string, blanks as "" or null) into
// rows for the Supabase tables in supabase/migrations/*_hubspot_sync.sql.

import type { HistoryEntry, HubSpotObject } from "./client";

export type ActivityType = "call" | "email" | "meeting" | "note" | "task";

// HubSpot object type name, and the property that holds its last-modified time.
export const OBJECTS = {
  company: { hubspot: "companies", modified: "hs_lastmodifieddate" },
  contact: { hubspot: "contacts", modified: "lastmodifieddate" },
  deal: { hubspot: "deals", modified: "hs_lastmodifieddate" },
  // Customer issues, on the CS deal's Tickets card (the Support Pipeline).
  ticket: { hubspot: "tickets", modified: "hs_lastmodifieddate" },
  call: { hubspot: "calls", modified: "hs_lastmodifieddate" },
  email: { hubspot: "emails", modified: "hs_lastmodifieddate" },
  meeting: { hubspot: "meetings", modified: "hs_lastmodifieddate" },
  note: { hubspot: "notes", modified: "hs_lastmodifieddate" },
  task: { hubspot: "tasks", modified: "hs_lastmodifieddate" },
} as const;

export type SyncedObject = keyof typeof OBJECTS;
export const ACTIVITY_TYPES: ActivityType[] = ["call", "email", "meeting", "note", "task"];

// Long email threads and notes are cut to this many characters.
const MAX_BODY = 20_000;

export const PROPERTIES: Record<SyncedObject, string[]> = {
  company: ["name", "domain", "city", "state", "phone", "hubspot_owner_id", "hs_merged_object_ids", "property_pms", "property_type", "number_of_rooms"],
  contact: ["firstname", "lastname", "email", "jobtitle", "phone", "mobilephone", "company", "hubspot_owner_id", "hs_merged_object_ids"],
  ticket: ["subject", "content", "hs_pipeline", "hs_pipeline_stage", "hs_ticket_priority", "hubspot_owner_id", "createdate", "closed_date", "hs_lastmodifieddate"],
  deal: [
    "hs_merged_object_ids",
    "dealname",
    "pipeline",
    "dealstage",
    "amount",
    "deal_currency_code",
    "hubspot_owner_id",
    "createdate",
    "closedate",
    "hs_next_step",
    "next_step_date",
    "notes_next_activity_date",
    "hs_next_meeting_start_time",
    "notes_last_contacted",
    "closed_lost_reason",
    // Ours (created in HubSpot for the dashboard): days after a loss to reconnect.
    "resurface_after_days",
    // Onboarding deals (the Delivery tab): who delivers it, and the Project Management group.
    "delivery_owner",
    "start_date",
    "target_date",
    "completed_date",
    "health",
    "latest_update",
    "links",
    // New business or Existing business (an upsell to a live customer).
    "dealtype",
    // Where the deal came from (Glamping Show, VRMA, DAI). The Deals screen filters by it.
    "deal_source",
    // SMB or Enterprise. Customer Success splits its customers by it.
    "deal_segment",
    // Ours: the HubSpot user who closed the deal (the owner brought it in).
    "closed_by",
    // What they bought: Dextr's products (several, separated by ";") and the contract length.
    "dextr_products",
    "contract_duration",
    // CS deals (the Customers tab): the Customer Success group.
    "cs_live_since",
    "cs_review_status",
    "cs_review_asked_on",
    "cs_testimonial_status",
    "cs_testimonial_asked_on",
    "cs_upsell_status",
    "cs_upsell_asked_on",
  ],
  call: [
    "hs_timestamp",
    "hubspot_owner_id",
    "hs_call_title",
    "hs_call_body",
    "hs_call_direction",
    "hs_call_status",
    "hs_call_disposition",
    "hs_call_duration",
    "hs_call_from_number",
    "hs_call_to_number",
    "hs_call_source",
    "hs_call_external_id",
    "hs_call_recording_url",
    "hs_createdate",
  ],
  email: [
    "hs_timestamp",
    "hubspot_owner_id",
    "hs_email_subject",
    "hs_email_text",
    "hs_email_direction",
    "hs_email_status",
    "hs_email_from_email",
    "hs_email_to_email",
    "hs_createdate",
  ],
  meeting: [
    "hs_timestamp",
    "hubspot_owner_id",
    "hs_meeting_title",
    "hs_meeting_body",
    "hs_internal_meeting_notes",
    "hs_meeting_start_time",
    "hs_meeting_end_time",
    "hs_meeting_outcome",
    "hs_meeting_location",
    "hs_createdate",
  ],
  note: ["hs_timestamp", "hubspot_owner_id", "hs_note_body", "hs_createdate"],
  task: [
    "hs_timestamp",
    "hubspot_owner_id",
    "hs_task_subject",
    "hs_task_body",
    "hs_task_status",
    "hs_task_type",
    "hs_task_completion_date",
    "hs_createdate",
  ],
};

/** A trimmed string, or null for blank. */
export function text(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const t = value.trim();
  return t === "" ? null : t;
}

/** A HubSpot numeric ID or number, or null. */
export function int(value: string | null | undefined): number | null {
  const t = text(value);
  if (t === null) return null;
  const n = Number(t);
  return Number.isSafeInteger(n) ? n : null;
}

export function num(value: string | null | undefined): number | null {
  const t = text(value);
  if (t === null) return null;
  const n = Number(t.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/**
 * "Resurface after (days)": a whole number of days from 1 to 10 years, or
 * null. The HubSpot field may be text, so "30", "30 days" or "30d" all read
 * as 30; anything without a number is ignored.
 */
export function resurfaceDays(value: string | null | undefined): number | null {
  const m = /\d+(\.\d+)?/.exec(text(value) ?? "");
  if (!m) return null;
  const days = Math.round(Number(m[0]));
  return days >= 1 && days <= 3650 ? days : null;
}

/** An ISO timestamp, or null. HubSpot sends ISO strings or epoch milliseconds. */
export function timestamp(value: string | null | undefined): string | null {
  const t = text(value);
  if (t === null) return null;
  const ms = /^\d+$/.test(t) ? Number(t) : Date.parse(t);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** A date-only property ("2026-10-14"), kept as a calendar date. */
export function dateOnly(value: string | null | undefined): string | null {
  const t = text(value);
  if (t === null) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(t);
  if (m) return m[1];
  // Some date properties come back as midnight-UTC epoch milliseconds.
  if (/^\d+$/.test(t)) return new Date(Number(t)).toISOString().slice(0, 10);
  return null;
}

function longText(value: string | null | undefined): string | null {
  const t = text(value);
  return t && t.length > MAX_BODY ? `${t.slice(0, MAX_BODY)}…` : t;
}

// Removes HTML tags from call/meeting/note bodies, which HubSpot stores as HTML.
export function stripHtml(value: string | null | undefined): string | null {
  const t = text(value);
  if (t === null) return null;
  const plain = t
    // Keep links as [label](url), so "WATCH FATHOM CLIP" still goes somewhere.
    .replace(/<a\b[^>]*\bhref\s*=\s*["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
      const label = inner.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      const url = href.replace(/&amp;/g, "&");
      return !label || label === url ? url : `[${label}](${url})`;
    })
    .replace(/<(br|\/p|\/div|\/li)\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return longText(plain);
}

export function mapCompany(o: HubSpotObject) {
  const p = o.properties;
  return {
    id: Number(o.id),
    name: text(p.name),
    domain: text(p.domain)?.toLowerCase() ?? null,
    city: text(p.city),
    state: text(p.state),
    phone: text(p.phone),
    pms: text(p.property_pms),
    property_type: text(p.property_type),
    rooms: int(p.number_of_rooms),
    owner_id: int(p.hubspot_owner_id),
    hs_modified_at: timestamp(p.hs_lastmodifieddate),
    archived: false,
  };
}

export function mapContact(o: HubSpotObject) {
  const p = o.properties;
  return {
    id: Number(o.id),
    first_name: text(p.firstname),
    last_name: text(p.lastname),
    email: text(p.email)?.toLowerCase() ?? null,
    job_title: text(p.jobtitle),
    phone: text(p.phone),
    mobile_phone: text(p.mobilephone),
    company_name: text(p.company),
    owner_id: int(p.hubspot_owner_id),
    hs_modified_at: timestamp(p.lastmodifieddate),
    archived: false,
  };
}

export function mapTicket(o: HubSpotObject) {
  const p = o.properties;
  return {
    id: Number(o.id),
    subject: text(p.subject),
    content: longText(p.content),
    pipeline_id: text(p.hs_pipeline),
    stage_id: text(p.hs_pipeline_stage),
    priority: text(p.hs_ticket_priority),
    owner_id: int(p.hubspot_owner_id),
    created_at: timestamp(p.createdate),
    closed_at: timestamp(p.closed_date),
    hs_modified_at: timestamp(p.hs_lastmodifieddate),
    archived: false,
  };
}

export function mapDeal(o: HubSpotObject) {
  const p = o.properties;
  return {
    id: Number(o.id),
    name: text(p.dealname),
    pipeline_id: text(p.pipeline),
    stage_id: text(p.dealstage),
    amount: num(p.amount),
    currency: text(p.deal_currency_code),
    owner_id: int(p.hubspot_owner_id),
    created_at: timestamp(p.createdate),
    close_date: timestamp(p.closedate),
    next_step: text(p.hs_next_step),
    next_step_date: dateOnly(p.next_step_date),
    next_activity_at: timestamp(p.notes_next_activity_date),
    next_meeting_at: timestamp(p.hs_next_meeting_start_time),
    last_contacted_at: timestamp(p.notes_last_contacted),
    closed_lost_reason: text(p.closed_lost_reason),
    resurface_after_days: resurfaceDays(p.resurface_after_days),
    delivery_owner_id: int(p.delivery_owner),
    start_date: dateOnly(p.start_date),
    target_date: dateOnly(p.target_date),
    completed_date: dateOnly(p.completed_date),
    health: text(p.health),
    latest_update: text(p.latest_update),
    links: text(p.links),
    deal_type: text(p.dealtype),
    deal_source: text(p.deal_source),
    deal_segment: text(p.deal_segment),
    closed_by_id: int(p.closed_by),
    dextr_products: text(p.dextr_products),
    contract_duration: text(p.contract_duration),
    cs_live_since: dateOnly(p.cs_live_since),
    cs_review_status: text(p.cs_review_status),
    cs_review_asked_on: dateOnly(p.cs_review_asked_on),
    cs_testimonial_status: text(p.cs_testimonial_status),
    cs_testimonial_asked_on: dateOnly(p.cs_testimonial_asked_on),
    cs_upsell_status: text(p.cs_upsell_status),
    cs_upsell_asked_on: dateOnly(p.cs_upsell_asked_on),
    hs_modified_at: timestamp(p.hs_lastmodifieddate),
    archived: false,
  };
}

export function mapActivity(type: ActivityType, o: HubSpotObject) {
  const p = o.properties;
  const base = {
    type,
    id: Number(o.id),
    occurred_at: timestamp(p.hs_timestamp),
    owner_id: int(p.hubspot_owner_id),
    hs_created_at: timestamp(p.hs_createdate),
    hs_modified_at: timestamp(p.hs_lastmodifieddate),
    archived: false,
  };
  switch (type) {
    case "call":
      return {
        ...base,
        title: text(p.hs_call_title),
        body: stripHtml(p.hs_call_body),
        direction: text(p.hs_call_direction),
        status: text(p.hs_call_status),
        duration_ms: int(p.hs_call_duration),
        details: compact({
          disposition: text(p.hs_call_disposition),
          from_number: text(p.hs_call_from_number),
          to_number: text(p.hs_call_to_number),
          source: text(p.hs_call_source),
          external_id: text(p.hs_call_external_id),
          recording_url: text(p.hs_call_recording_url),
        }),
      };
    case "email":
      return {
        ...base,
        title: text(p.hs_email_subject),
        body: longText(p.hs_email_text),
        direction: text(p.hs_email_direction),
        status: text(p.hs_email_status),
        duration_ms: null,
        details: compact({
          from: text(p.hs_email_from_email),
          to: text(p.hs_email_to_email),
        }),
      };
    case "meeting": {
      const start = timestamp(p.hs_meeting_start_time);
      const end = timestamp(p.hs_meeting_end_time);
      return {
        ...base,
        occurred_at: start ?? base.occurred_at,
        title: text(p.hs_meeting_title),
        body: stripHtml(p.hs_meeting_body) ?? stripHtml(p.hs_internal_meeting_notes),
        direction: null,
        status: text(p.hs_meeting_outcome),
        duration_ms: start && end ? Math.max(0, Date.parse(end) - Date.parse(start)) : null,
        details: compact({
          end_at: end,
          location: text(p.hs_meeting_location),
          internal_notes: stripHtml(p.hs_internal_meeting_notes),
        }),
      };
    }
    case "note":
      return { ...base, title: null, body: stripHtml(p.hs_note_body), direction: null, status: null, duration_ms: null, details: {} };
    case "task":
      return {
        ...base,
        title: text(p.hs_task_subject),
        body: stripHtml(p.hs_task_body),
        direction: null,
        status: text(p.hs_task_status),
        duration_ms: null,
        details: compact({
          task_type: text(p.hs_task_type),
          completed_at: timestamp(p.hs_task_completion_date),
        }),
      };
  }
}

/**
 * IDs of records merged into this one. HubSpot keeps the surviving record
 * and lists the absorbed IDs, separated by semicolons.
 */
export function mergedIds(o: HubSpotObject): number[] {
  const t = text(o.properties.hs_merged_object_ids);
  if (t === null) return [];
  return t
    .split(";")
    .map((v) => int(v))
    .filter((v): v is number => v !== null && v !== Number(o.id));
}

function compact(o: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));
}

/**
 * Each time a deal entered a stage, oldest first, from HubSpot's dealstage
 * history (which is newest first). A stage set again while the deal was
 * already in it is not a new entry.
 */
export function stageEntries(dealId: string, history: HistoryEntry[] | undefined) {
  const sorted = [...(history ?? [])]
    .filter((h) => text(h.value) !== null && Number.isFinite(Date.parse(h.timestamp)))
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const out: {
    deal_id: number;
    stage_id: string;
    entered_at: string;
    source_type: string | null;
    updated_by_user_id: number | null;
  }[] = [];
  let current: string | null = null;
  for (const h of sorted) {
    if (h.value === current) continue;
    current = h.value;
    out.push({
      deal_id: Number(dealId),
      stage_id: h.value,
      entered_at: new Date(Date.parse(h.timestamp)).toISOString(),
      source_type: h.sourceType ?? null,
      updated_by_user_id: h.updatedByUserId ?? null,
    });
  }
  return out;
}
