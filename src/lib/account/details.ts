// What an account page shows about the customer beyond its deals: the
// property, what they bought and how much has been said so far. Pure, so it's
// unit-tested (details.test.ts); lib/account/page.ts and lib/delivery/project.ts read.

import type { TimelineItem } from "@/lib/activity/account";

export type PropertyFacts = {
  name: string | null;
  domain: string | null;
  place: string | null;
  phone: string | null;
  pms: string | null;
  propertyType: string | null;
  rooms: number | null;
};

export type Purchase = {
  products: string[];
  /** Amount: the monthly fee. */
  monthly: number | null;
  contract: string | null;
  soldBy: string | null;
  closedBy: string | null;
  wonAt: string | null;
};

export type ContactFacts = { name: string; jobTitle: string | null; email: string | null; phone: string | null };

export type ActivityCounts = { calls: number; emails: number; meetings: number; notes: number };

// HubSpot's option values, as its property settings label them.
const PROPERTY_TYPES: Record<string, string> = { hotel: "Hotel", resort: "Resort", vacation_rental: "Vacation rental", property_management_company: "Property management company" };
const CONTRACTS: Record<string, string> = { "6_months": "6 months", "12_months": "12 months", "24_months": "24 months" };

export function propertyFacts(c: { name: string | null; domain: string | null; city: string | null; state: string | null; phone: string | null; pms: string | null; property_type: string | null; rooms: number | null }): PropertyFacts {
  return {
    name: c.name,
    domain: c.domain,
    place: [c.city, c.state].filter(Boolean).join(", ") || null,
    phone: c.phone,
    pms: c.pms,
    propertyType: c.property_type ? (PROPERTY_TYPES[c.property_type] ?? c.property_type) : null,
    rooms: c.rooms,
  };
}

/** HubSpot keeps a multi-select as "Danny Voice;Doss". */
export function productList(value: string | null): string[] {
  return (value ?? "")
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean);
}

export function contractLabel(value: string | null): string | null {
  return value ? (CONTRACTS[value] ?? value) : null;
}

export function contactFacts(c: { first_name: string | null; last_name: string | null; email: string | null; job_title: string | null; phone: string | null; mobile_phone: string | null }): ContactFacts {
  return { name: [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || "Unnamed contact", jobTitle: c.job_title, email: c.email, phone: c.phone ?? c.mobile_phone };
}

export function activityCounts(items: TimelineItem[]): ActivityCounts {
  const n = (kind: TimelineItem["kind"]) => items.filter((i) => i.kind === kind).length;
  return { calls: n("call"), emails: n("email"), meetings: n("meeting"), notes: n("note") };
}
