import { describe, expect, it } from "vitest";
import { countsByPerson, feedHref, feedLine, feedRange, readFeedQuery, type FeedRow } from "./feed";

const row = (o: Partial<FeedRow>): FeedRow => ({
  type: "call",
  id: 1,
  at: "2026-12-07T18:00:00Z",
  owner_id: 7,
  title: null,
  direction: null,
  status: null,
  duration_ms: null,
  disposition: null,
  due_at: null,
  snippet: null,
  people: null,
  source: "hubspot",
  deal: null,
  ...o,
});

describe("readFeedQuery and feedHref", () => {
  it("defaults to the whole team, every type, the last 7 days, page 1", () => {
    const q = readFeedQuery({});
    expect(q).toEqual({ people: [], types: [], range: "7d", from: null, to: null, deal: null, page: 1 });
    expect(feedHref(q)).toBe("/activity");
  });

  it("reads people, types, a custom range, a deal and a page, and writes them back", () => {
    const q = readFeedQuery({ person: "7,9,7,x", type: "call,email,bogus", range: "custom", from: "2026-12-01", to: "2026-12-05", deal: "42", page: "3" });
    expect(q).toEqual({ people: [7, 9], types: ["call", "email"], range: "custom", from: "2026-12-01", to: "2026-12-05", deal: 42, page: 3 });
    expect(feedHref(q)).toBe("/activity?person=7%2C9&type=call%2Cemail&range=custom&from=2026-12-01&to=2026-12-05&deal=42&page=3");
  });

  it("ignores dates unless the range is custom, and junk values", () => {
    expect(readFeedQuery({ range: "30d", from: "2026-12-01", to: "2026-12-05", deal: "-1", page: "0" })).toMatchObject({ range: "30d", from: null, to: null, deal: null, page: 1 });
    expect(readFeedQuery({ range: "forever" }).range).toBe("7d");
  });
});

describe("feedRange (Pacific)", () => {
  // Tuesday Dec 8 2026, 10:00 AM Pacific.
  const now = new Date("2026-12-08T18:00:00Z");

  it("today, yesterday and this week", () => {
    expect(feedRange({ range: "today", from: null, to: null }, now)).toEqual({ start: new Date("2026-12-08T08:00:00Z"), end: new Date("2026-12-09T08:00:00Z") });
    expect(feedRange({ range: "yesterday", from: null, to: null }, now)).toEqual({ start: new Date("2026-12-07T08:00:00Z"), end: new Date("2026-12-08T08:00:00Z") });
    expect(feedRange({ range: "week", from: null, to: null }, now)).toEqual({ start: new Date("2026-12-06T08:00:00Z"), end: new Date("2026-12-13T08:00:00Z") });
  });

  it("the last 7 and 30 days include today", () => {
    expect(feedRange({ range: "7d", from: null, to: null }, now)).toEqual({ start: new Date("2026-12-02T08:00:00Z"), end: new Date("2026-12-09T08:00:00Z") });
    // Across the end of daylight saving (Nov 1): Nov 9 starts at 8:00 UTC too.
    expect(feedRange({ range: "30d", from: null, to: null }, now)).toEqual({ start: new Date("2026-11-09T08:00:00Z"), end: new Date("2026-12-09T08:00:00Z") });
  });

  it("the last 30 days before daylight saving ends start at 7:00 UTC", () => {
    expect(feedRange({ range: "30d", from: null, to: null }, new Date("2026-11-15T18:00:00Z"))).toEqual({ start: new Date("2026-10-17T07:00:00Z"), end: new Date("2026-11-16T08:00:00Z") });
  });

  it("a custom range covers whole days and is at most 31 days", () => {
    expect(feedRange({ range: "custom", from: "2026-12-01", to: "2026-12-01" }, now)).toEqual({ start: new Date("2026-12-01T08:00:00Z"), end: new Date("2026-12-02T08:00:00Z") });
    expect(feedRange({ range: "custom", from: "2026-11-01", to: "2026-12-01" }, now)).toHaveProperty("start");
    expect(feedRange({ range: "custom", from: "2026-11-01", to: "2026-12-02" }, now)).toEqual({ error: "Pick 31 days or fewer." });
    expect(feedRange({ range: "custom", from: "2026-12-05", to: "2026-12-01" }, now)).toHaveProperty("error");
    expect(feedRange({ range: "custom", from: null, to: null }, now)).toHaveProperty("error");
  });
});

describe("feedLine", () => {
  it("describes calls, with the number for an Aircall-only call", () => {
    expect(feedLine(row({ direction: "OUTBOUND", disposition: "f240bbac-87c9-4f6e-bf70-924b57d47db7", duration_ms: 372_000, title: "Call with Harbor Inn" }))).toMatchObject({
      what: "Outbound call, connected, 6:12",
      detail: "Call with Harbor Inn",
    });
    expect(feedLine(row({ id: -55, source: "aircall", direction: "OUTBOUND", disposition: "73a0d17f-1163-4015-bdd5-ec830791da20", people: ["+15551234567"] }))).toMatchObject({
      what: "Outbound call, no answer",
      detail: "+15551234567",
      key: "aircall:call:-55",
    });
    expect(feedLine(row({ direction: "INBOUND" })).what).toBe("Inbound call");
  });

  it("describes sent and received emails with who they were with", () => {
    expect(feedLine(row({ type: "email", direction: "EMAIL", title: "Re: Re: Pricing", people: ["a@x.com", "b@x.com", "c@x.com"] }))).toMatchObject({ what: "Sent: Pricing", detail: "To a@x.com, b@x.com and 1 more", inbound: false });
    expect(feedLine(row({ type: "email", direction: "INCOMING_EMAIL", title: "", people: ["a@x.com"] }))).toMatchObject({ what: "Received: (no subject)", detail: "From a@x.com", inbound: true });
  });

  it("describes meetings, notes and tasks", () => {
    expect(feedLine(row({ type: "meeting", title: "Demo: Harbor Inn", status: "COMPLETED" }))).toMatchObject({ what: "Meeting: Demo: Harbor Inn", detail: "Completed" });
    expect(feedLine(row({ type: "note", snippet: "  Spoke to the GM.  " }))).toMatchObject({ what: "Note", detail: "Spoke to the GM." });
    expect(feedLine(row({ type: "task", title: "Follow up", status: "NOT_STARTED", due_at: "2026-12-10T17:00:00Z" }))).toMatchObject({ what: "Task: Follow up", detail: "Not started", dueAt: "2026-12-10T17:00:00Z" });
    expect(feedLine(row({ type: "task", title: "Send deck", status: "COMPLETED" })).detail).toBe("Done");
  });

  it("names a deal with no name by its id", () => {
    expect(feedLine(row({ deal: { id: 9, name: null } })).deal).toEqual({ id: 9, name: "Deal 9" });
  });
});

describe("countsByPerson", () => {
  it("adds up each person's types, busiest first", () => {
    const out = countsByPerson(
      [
        { owner_id: 1, type: "call", n: 3 },
        { owner_id: 2, type: "call", n: 10 },
        { owner_id: 1, type: "email", n: 2 },
        { owner_id: 2, type: "meeting", n: 1 },
      ],
      new Map([[1, "Alex"]]),
    );
    expect(out.map((p) => [p.name, p.total])).toEqual([
      ["Owner 2", 11],
      ["Alex", 5],
    ]);
    expect(out[1].byType).toEqual({ call: 3, email: 2, meeting: 0, note: 0, task: 0 });
  });
});
