import { describe, expect, it } from "vitest";
import type { ActivityDeal } from "@/lib/activity/load";
import type { TimelineItem } from "@/lib/activity/account";
import { filterDeals, hoursMinutes, personActivityDigest, matchOwners, nameMatches, normalize, pct, timelineDigest } from "./shape";

const deal = (d: Partial<ActivityDeal>): ActivityDeal => ({
  id: 1,
  name: "Harbor Inn",
  stage: "demo_held",
  stageLabel: "Demo Held",
  open: true,
  ownerId: 1,
  owner: "Divya Arora",
  acv: 3600,
  source: null,
  createdAt: null,
  timing: null,
  timingLabel: null,
  pushed: null,
  lastTouch: null,
  daysSinceTouch: 2,
  touchLevel: 0,
  daysInStage: 3,
  nextStepLabel: null,
  flags: [],
  touches30d: 0,
  lostReason: null,
  reconnect: null,
  ...d,
});

describe("name matching", () => {
  it("ignores case, accents, punctuation and word order", () => {
    expect(normalize("Café  Harbor-Inn & Spa!")).toBe("cafe harbor inn spa");
    expect(nameMatches("Harbor Inn & Spa - Mark", "spa harbor")).toBe(true);
    expect(nameMatches("Harbor Inn", "lenox")).toBe(false);
  });
  it("owner: an exact full name wins over partial matches", () => {
    const names = ["Alex Ramirez", "Alex Woolsey", "Divya Arora"];
    expect(matchOwners(names, "alex ramirez")).toEqual(["Alex Ramirez"]);
    expect(matchOwners(names, "Alex")).toEqual(["Alex Ramirez", "Alex Woolsey"]);
    expect(matchOwners(names, "arora")).toEqual(["Divya Arora"]);
    expect(matchOwners(names, "nobody")).toEqual([]);
  });
});

describe("filterDeals", () => {
  const deals = [
    deal({ id: 1, name: "Harbor Inn", acv: 3600, flags: ["stuck"] }),
    deal({ id: 2, name: "Lenox Hotel", owner: "Alex Ramirez", acv: 9600, daysSinceTouch: 12, stage: "negotiations", stageLabel: "Negotiations" }),
    deal({ id: 3, name: "Closed One", open: false, stage: "closed_won", stageLabel: "Closed Won", acv: 1200 }),
    deal({ id: 4, name: "Never Touched", acv: null, daysSinceTouch: null }),
  ];
  const companies = new Map([[2, "Lenox Group"]]);

  it("open deals by default, biggest first, deals with no amount last", () => {
    const r = filterDeals(deals, {}, companies);
    expect(r.total).toBe(3);
    expect(r.shown.map((d) => d.id)).toEqual([2, 1, 4]);
  });
  it("searches deal and company names, and filters by owner first name, stage and warning", () => {
    expect(filterDeals(deals, { query: "lenox group" }, companies).shown.map((d) => d.id)).toEqual([2]);
    expect(filterDeals(deals, { owner: "alex" }, companies)).toMatchObject({ total: 1, owners_matched: ["Alex Ramirez"] });
    expect(filterDeals(deals, { stage: "negotiations" }, companies).total).toBe(1);
    expect(filterDeals(deals, { warning: "Stuck" }, companies).shown.map((d) => d.id)).toEqual([1]);
    expect(filterDeals(deals, { warning: "made up" }, companies).total).toBe(0);
  });
  it("amount missing or set, at any stage", () => {
    expect(filterDeals(deals, { amount: "missing" }, companies).shown.map((d) => d.id)).toEqual([4]);
    expect(filterDeals(deals, { amount: "set" }, companies).total).toBe(2);
  });
  it("untouched for over N days includes deals never touched", () => {
    expect(filterDeals(deals, { untouchedOverDays: 7 }, companies).shown.map((d) => d.id).sort()).toEqual([2, 4]);
  });
  it("won and lost, and a limit capped at 40", () => {
    expect(filterDeals(deals, { status: "won" }, companies).shown.map((d) => d.id)).toEqual([3]);
    expect(filterDeals(deals, { status: "all", limit: 1 }, companies)).toMatchObject({ total: 4, shown: [{ id: 2 }] });
    expect(filterDeals(Array.from({ length: 60 }, (_, i) => deal({ id: i })), { limit: 500 }, companies).shown).toHaveLength(40);
  });
  it("counts per owner and totals ACV, so the assistant never counts a list", () => {
    const r = filterDeals(deals, { status: "all" }, companies);
    expect(r.by_owner).toEqual([
      { owner: "Divya Arora", deals: 3 },
      { owner: "Alex Ramirez", deals: 1 },
    ]);
    expect(r).toMatchObject({ total_acv: 3600 + 9600 + 1200, without_amount: 1 });
  });
  it("each row links to the deal's page and names its warnings", () => {
    const [row] = filterDeals(deals, { query: "harbor" }, companies).shown;
    expect(row).toMatchObject({ link: "/deals?deal=1", warnings: ["Stuck"], company: null });
  });
});

describe("timelineDigest", () => {
  const item = (t: Partial<TimelineItem>): TimelineItem => ({ key: "k", kind: "email", at: "2026-10-16T17:00:00Z", who: "Divya", title: null, body: null, direction: null, status: null, durationMs: null, details: {}, ...t });
  it("one line per entry, newest first as given, with a short note", () => {
    const out = timelineDigest([
      item({ kind: "stage", fromStage: "Demo Scheduled", toStage: "Demo Held", who: null }),
      item({ kind: "call", direction: "OUTBOUND", durationMs: 372_000, details: { disposition: "f240bbac-87c9-4f6e-bf70-924b57d47db7" } }),
      item({ kind: "email", title: "Re: Re: Pricing", body: "Hi Jane,\n\nAttached is the   pricing." }),
    ]);
    expect(out.map((e) => e.what)).toEqual(["Stage: Demo Scheduled → Demo Held", "Call, outbound, connected, 6:12", "Email: Pricing"]);
    expect(out[0].when).toBe("Oct 16, 10:00 AM PT");
    expect(out[2].note).toBe("Hi Jane, Attached is the pricing.");
  });
  it("marks meetings booked for later as upcoming", () => {
    const now = new Date("2026-10-19T13:00:00Z");
    const out = timelineDigest([item({ kind: "meeting", at: "2026-11-17T20:00:00Z", title: "Demo follow-up" }), item({ kind: "meeting", at: "2026-10-01T20:00:00Z" })], 15, now);
    expect(out[0].upcoming).toBe(true);
    expect(out[1].upcoming).toBeUndefined();
  });
  it("keeps notes short and stops at the limit", () => {
    const out = timelineDigest(Array.from({ length: 30 }, () => item({ body: "x".repeat(1000) })), 5);
    expect(out).toHaveLength(5);
    expect(out[0].note).toHaveLength(280);
  });
});

describe("formatting", () => {
  it("hours and minutes, and percentages", () => {
    expect(hoursMinutes(26_400)).toBe("7h 20m");
    expect(hoursMinutes(7_019)).toBe("1h 56m"); // as Home shows it, not rounded up to 1h 57m
    expect(hoursMinutes(null)).toBeNull();
    expect(pct(0.6213)).toBe("62.1%");
    expect(pct(null)).toBeNull();
  });
});

describe("personActivityDigest", () => {
  it("Pacific times, talk time as on Home, tidy subjects and deal links", () => {
    const out = personActivityDigest({
      totals: { calls: 3, connected: 2, talk_s: 7_019, emails_sent: 1, people_emailed: 1, replies_received: 2, people_replied: 1, meetings_accepted: 1, meetings: 0 },
      by_day: [{ day: "2026-10-20", calls: 3, connected: 2, talk_s: 7_019, emails_sent: 1, replies_received: 2, meetings_accepted: 1, meetings: 0 }],
      replies: [{ at: "2026-10-20T18:00:00Z", subject: "RE: Pricing", from: ["jane@inn.com"], deal: null }],
      emails_sent: [{ at: "2026-10-20T16:38:00Z", subject: "Re: Re: Pricing", to: ["jane@inn.com"], deal: { id: 12, name: "Harbor Inn" } }],
      calls: [{ at: "2026-10-20T17:00:00Z", connected: false, talk_s: 0, deal: null }],
      meetings: [],
    });
    expect(out.totals).toMatchObject({ calls_attempted: 3, talk_time: "1h 56m", emails_sent_outside_dextr: 1, people_who_replied: 1, reply_emails: 2, meetings_accepted: 1 });
    expect(out.replies[0]).toMatchObject({ from: ["jane@inn.com"], subject: "Pricing" });
    expect(out.by_day[0].day).toBe("Tue, Oct 20");
    expect(out.emails_sent[0]).toEqual({ when: "Oct 20, 9:38 AM PT", subject: "Pricing", to: ["jane@inn.com"], deal: { name: "Harbor Inn", link: "/deals?deal=12" } });
    expect(out.calls[0]).toMatchObject({ connected: false, talk_time: null, deal: null });
  });
});
