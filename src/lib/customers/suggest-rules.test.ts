import { describe, expect, it } from "vitest";
import { checkable, customerOf, fromCustomer, obviouslyNotTicket, readVerdict, threadBefore, threadState, triagePrompt, type CsEmail, type ThreadRow } from "./suggest-rules";

// Nov 24, 2026, 10 AM Pacific.
const NOW = new Date("2026-11-24T18:00:00Z");

let n = 0;
const email = (e: Partial<CsEmail>): CsEmail => ({
  id: ++n,
  occurred_at: "2026-11-23T18:00:00Z",
  title: "Payment issue",
  body: "Hi, we can't charge no-shows.",
  sender: "michael@thehendersonnc.com",
  direct_deals: [],
  company_deals: [100],
  contact_deals: [],
  suggestion_id: null,
  attempts: null,
  ...e,
});

const text = (t: string) => ({ content: [{ type: "text" as const, text: t, citations: null }], stop_reason: "end_turn" as const });

describe("fromCustomer", () => {
  it("goes by the sender's address, not HubSpot's direction", () => {
    expect(fromCustomer({ sender: "michael@thehendersonnc.com" })).toBe(true);
    expect(fromCustomer({ sender: "Ashok.K@dextr.ai" })).toBe(false);
    expect(fromCustomer({ sender: "Sydnie Suskind <sydnie@dextr.ai>" })).toBe(false);
    expect(fromCustomer({ sender: null })).toBe(false);
  });
});

describe("customerOf", () => {
  it("prefers a deal linked directly, then the company's, then the contact's", () => {
    expect(customerOf({ direct_deals: [7], company_deals: [100], contact_deals: [200] })).toBe(7);
    expect(customerOf({ direct_deals: [], company_deals: [100, 100], contact_deals: [200] })).toBe(100);
    expect(customerOf({ direct_deals: [], company_deals: [], contact_deals: [200] })).toBe(200);
  });
  it("won't guess between two customers", () => {
    expect(customerOf({ direct_deals: [7, 8], company_deals: [], contact_deals: [] })).toBeNull();
    expect(customerOf({ direct_deals: [], company_deals: [100, 101], contact_deals: [200] })).toBeNull();
    expect(customerOf({ direct_deals: [], company_deals: [], contact_deals: [] })).toBeNull();
  });
});

describe("checkable", () => {
  it("only customers' emails from the last week, oldest first", () => {
    const a = email({ occurred_at: "2026-11-23T18:00:00Z" });
    const b = email({ occurred_at: "2026-11-20T18:00:00Z" });
    const ours = email({ sender: "sydnie@dextr.ai" });
    const old = email({ occurred_at: "2026-11-10T18:00:00Z" });
    expect(checkable([a, b, ours, old], NOW).map((e) => e.id)).toEqual([b.id, a.id]);
  });
});

describe("threadState", () => {
  const row = (r: Partial<ThreadRow>): ThreadRow => ({ id: 1, deal_id: 100, thread_key: "payment issue", status: "pending", email_at: "2026-11-20T00:00:00Z", subject: "No-show charges fail", ...r });
  const AT = "2026-11-23T00:00:00Z";
  it("a later email joins a suggestion still waiting", () => {
    expect(threadState([row({ id: 2 })], 100, "payment issue", AT)).toEqual({ followUpOf: 2 });
    expect(threadState([row({ id: 3, status: "checking" })], 100, "payment issue", AT)).toEqual({ followUpOf: 3 });
  });
  it("after a ticket, it's checked again with the ticket named", () => {
    expect(threadState([row({ status: "created" })], 100, "payment issue", AT)).toEqual({ ticket: "No-show charges fail" });
  });
  it("the latest in the thread decides", () => {
    const rows = [row({ id: 1, status: "created", email_at: "2026-11-15T00:00:00Z" }), row({ id: 2, status: "pending", email_at: "2026-11-21T00:00:00Z" })];
    expect(threadState(rows, 100, "payment issue", AT)).toEqual({ followUpOf: 2 });
  });
  it("ignores other customers, other threads, things that went nowhere, and anything over two weeks earlier", () => {
    expect(threadState([row({ deal_id: 200 })], 100, "payment issue", AT)).toBeNull();
    expect(threadState([row({ thread_key: "thanks" })], 100, "payment issue", AT)).toBeNull();
    expect(threadState([row({ status: "not_ticket" }), row({ status: "dismissed" })], 100, "payment issue", AT)).toBeNull();
    expect(threadState([row({ email_at: "2026-11-01T00:00:00Z" })], 100, "payment issue", AT)).toBeNull();
  });
  it("a blank subject is never a thread", () => {
    expect(threadState([row({ thread_key: "" })], 100, "", AT)).toBeNull();
  });
});

describe("obviouslyNotTicket", () => {
  it("spots a newsletter without asking Claude", () => {
    expect(obviouslyNotTicket(email({ title: "Fall Colors", body: `${"x ".repeat(300)} Unsubscribe | Update Profile` }))).toBe(true);
    expect(obviouslyNotTicket(email({}))).toBe(false);
    expect(obviouslyNotTicket(email({ title: "Accepted: Dextr AI + Gather Hospitality: Session 2" }))).toBe(true);
  });
});

describe("threadBefore", () => {
  it("earlier emails in the same thread to the same customer, oldest first, at most four", () => {
    const thread = [1, 2, 3, 4, 5].map((d) => email({ title: d % 2 ? "Re: Payment issue" : "Payment issue", occurred_at: `2026-11-1${d}T18:00:00Z` }));
    const other = email({ title: "Fall colors", occurred_at: "2026-11-16T18:00:00Z" });
    const elsewhere = email({ occurred_at: "2026-11-16T18:00:00Z", company_deals: [999] });
    const latest = email({ title: "RE: payment issue", occurred_at: "2026-11-20T18:00:00Z" });
    expect(threadBefore(latest, [...thread, other, elsewhere, latest], 100).map((e) => e.id)).toEqual(thread.slice(1).map((e) => e.id));
  });
});

describe("triagePrompt", () => {
  it("names the customer and marks who wrote each email, without the quoted history", () => {
    const earlier = email({ sender: "sydnie@dextr.ai", body: "We switched you to ResNexus." });
    const latest = email({ body: "It works but we can't charge no-shows.\n\nOn Mon, Oct 26, 2026 at 9 AM Sydnie wrote:\n> old" });
    const p = triagePrompt({ customer: "The Henderson", email: latest, earlier: [earlier] });
    expect(p).toContain("Customer: The Henderson");
    expect(p).toContain("sydnie@dextr.ai (Dextr)");
    expect(p).toContain("michael@thehendersonnc.com (the customer)");
    expect(p).toContain("can't charge no-shows");
    expect(p).not.toContain("> old");
    expect(p).not.toContain("already made");
  });
  it("names a ticket already made from the thread", () => {
    expect(triagePrompt({ customer: "The Henderson", email: email({}), earlier: [], existingTicket: "No-show charges fail" })).toContain('A ticket was already made from this thread: "No-show charges fail"');
  });
});

describe("readVerdict", () => {
  it("reads a ticket", () => {
    expect(readVerdict(text(JSON.stringify({ is_ticket: true, subject: " No-show charges fail ", description: "Can't charge.", priority: "HIGH", reason: "Payments broken." })))).toEqual({
      isTicket: true,
      subject: "No-show charges fail",
      description: "Can't charge.",
      priority: "HIGH",
      reason: "Payments broken.",
    });
  });
  it("reads a no, and fills in a priority it doesn't know", () => {
    expect(readVerdict(text(JSON.stringify({ is_ticket: false, subject: "", description: "", priority: "SOON", reason: "Just thanks." })))).toMatchObject({ isTicket: false, priority: "MEDIUM" });
  });
  it("trims a draft to what HubSpot and the form accept", () => {
    const v = readVerdict(text(JSON.stringify({ is_ticket: true, subject: "x".repeat(500), description: "y".repeat(9000), priority: "LOW", reason: "r" })));
    expect("subject" in v && v.subject.length).toBe(200);
    expect("description" in v && v.description.length).toBe(5000);
  });
  it("turns bad answers into errors", () => {
    expect(readVerdict({ content: [], stop_reason: "refusal" })).toEqual({ error: "Claude declined to read this email." });
    expect(readVerdict({ content: [], stop_reason: "max_tokens" })).toEqual({ error: "Claude's answer was cut off." });
    expect(readVerdict(text("not json"))).toEqual({ error: "Claude's answer wasn't in the expected format." });
    expect(readVerdict(text(JSON.stringify({ is_ticket: true, subject: " ", reason: "r" })))).toEqual({ error: "Claude called it a ticket but gave it no name." });
  });
});
