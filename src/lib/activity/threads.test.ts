import { describe, expect, it } from "vitest";
import type { TimelineItem } from "./account";
import { emailThreads, isBulk, isCalendarNotice, latestFromCustomer, ownText, threadSubject } from "./threads";

let n = 0;
function email(at: string, title: string, from: string, body = "Hi", direction = "INCOMING_EMAIL"): TimelineItem {
  n++;
  return { key: `email:${n}`, kind: "email", at, who: "Sajid", title, body, direction, status: null, durationMs: null, details: { from, to: "x@y.com" } };
}

describe("threadSubject", () => {
  it("takes off reply and forward prefixes", () => {
    expect(threadSubject("Re: RE: Fwd:  The Henderson: payment update")).toBe("the henderson: payment update");
    expect(threadSubject("AW: Re[2]: Payment")).toBe("payment");
  });
});

describe("ownText", () => {
  it("cuts a Gmail quote, even when 'wrote:' wraps to the next line", () => {
    const body = "Thanks, Sydnie.\n\nMichael\n\nOn Wed, Oct 21, 2026 at 10:50 AM Sydnie Suskind <sydnie@dextr.ai>\nwrote:\n> Hi Michael";
    expect(ownText(body)).toBe("Thanks, Sydnie.\n\nMichael");
  });
  it("cuts an Outlook quote", () => {
    expect(ownText("Sounds good.\nFrom: Sajid\nSent: Monday\nTo: Neil\nOld text")).toBe("Sounds good.");
  });
  it("keeps the whole email when it is all quote", () => {
    expect(ownText("> only quoted")).toBe("> only quoted");
  });
});

describe("isBulk", () => {
  it("spots newsletters and automated senders", () => {
    expect(isBulk({ fromUs: false, from: "info@thehendersonnc.com", subject: "Fall Colors", body: `${"x ".repeat(300)} US Unsubscribe | Update Profile | Constant Contact Data Notice` })).toBe(true);
    expect(isBulk({ fromUs: false, from: "dse_NA4@docusign.net", subject: "Completed: MSA", body: "Hello Sajid" })).toBe(true);
  });
  it("never counts a reply or a Dextr email", () => {
    expect(isBulk({ fromUs: false, from: "integrations@cloudbeds.com", subject: "Re: Test account", body: "unsubscribe" })).toBe(false);
    expect(isBulk({ fromUs: true, from: "sajid@dextr.ai", subject: "News", body: "View in browser" })).toBe(false);
  });
  it("leaves the hotel's own emails alone", () => {
    expect(isBulk({ fromUs: false, from: "info@thehendersonnc.com", subject: "Payment", body: "Hi guys,\nthis is working well" })).toBe(false);
  });
});

describe("emailThreads", () => {
  it("groups by subject, oldest first, newest thread first, and tells who's at Dextr by address", () => {
    const threads = emailThreads([
      email("2026-10-22T16:00:00Z", "The Henderson: payment update", "sydnie@dextr.ai", "Hi", "EMAIL"),
      email("2026-10-23T17:00:00Z", "Fall Colors", "info@thehendersonnc.com", `${"x ".repeat(300)} Unsubscribe | Update Profile`),
      email("2026-10-27T02:00:00Z", "Re: The Henderson: payment update", "info@thehendersonnc.com"),
      // Logged from Sajid's inbox, so HubSpot calls it incoming.
      email("2026-10-28T09:00:00Z", "Re: The Henderson: payment update", "ashok.k@dextr.ai"),
      email("2026-10-24T09:00:00Z", "Re: Payment", "info@thehendersonnc.com"),
    ]);
    expect(threads.map((t) => [t.subject, t.messages.length, t.other])).toEqual([
      ["The Henderson: payment update", 3, false],
      ["Payment", 1, false],
      ["Fall Colors", 1, true],
    ]);
    const payment = threads[0];
    expect(payment.messages.map((m) => m.fromUs)).toEqual([true, false, true]);
    expect(payment.firstAt).toBe("2026-10-22T16:00:00Z");
    expect(payment.lastAt).toBe("2026-10-28T09:00:00Z");
  });

  it("starts a new thread after a long gap", () => {
    const threads = emailThreads([email("2026-01-05T00:00:00Z", "Payment", "a@b.com"), email("2026-06-05T00:00:00Z", "Re: Payment", "a@b.com")]);
    expect(threads).toHaveLength(2);
  });

  it("never threads newsletters together", () => {
    const threads = emailThreads([email("2026-10-01T00:00:00Z", "Weekly", "news@hotel.com"), email("2026-10-08T00:00:00Z", "Weekly", "news@hotel.com")]);
    expect(threads.map((t) => t.messages.length)).toEqual([1, 1]);
  });
});

describe("latestFromCustomer", () => {
  it("is the customer's latest email, or the latest when Dextr wrote them all", () => {
    const [t] = emailThreads([
      email("2026-10-22T16:00:00Z", "Payment", "michael@hotel.com"),
      email("2026-10-23T16:00:00Z", "Re: Payment", "michael@hotel.com"),
      email("2026-10-24T16:00:00Z", "Re: Payment", "sydnie@dextr.ai"),
    ]);
    expect(latestFromCustomer(t).at).toBe("2026-10-23T16:00:00Z");
    const [ours] = emailThreads([email("2026-10-22T16:00:00Z", "Hello", "sydnie@dextr.ai"), email("2026-10-23T16:00:00Z", "Re: Hello", "sajid@dextr.ai")]);
    expect(latestFromCustomer(ours).at).toBe("2026-10-23T16:00:00Z");
  });
});

describe("isCalendarNotice", () => {
  it("spots Google Calendar and Outlook notices", () => {
    for (const s of ["Accepted: ORR <> Dextr AI", "Declined: Demo", "Tentatively Accepted: Call", "Tentative: Call", "Invitation: Teams Tech Connect @ Thu", "Updated invitation with note: Session 2", "Canceled event: Demo", "Cancelled: Weekly sync"]) {
      expect(isCalendarNotice(s)).toBe(true);
    }
  });
  it("leaves real subjects alone, including a booking cancellation", () => {
    for (const s of ["Re: Accepted the proposal?", "Cancellation: guest card declined", "Payment issue", "", null]) expect(isCalendarNotice(s)).toBe(false);
  });
});

describe("emailThreads and calendar notices", () => {
  it("puts calendar notices in other mail, even Dextr's own invitations, and never threads them", () => {
    const threads = emailThreads([
      email("2026-10-29T04:00:00Z", "Invitation: Tech Connect @ Thu", "arshad@dextr.ai"),
      email("2026-10-29T05:00:00Z", "Accepted: Tech Connect @ Thu", "jason@perkinslive.com"),
      email("2026-10-29T06:00:00Z", "Accepted: Tech Connect @ Thu", "sajid@dextr.ai"),
      email("2026-10-29T07:00:00Z", "Payment issue", "jason@perkinslive.com"),
    ]);
    expect(threads.filter((t) => t.other)).toHaveLength(3);
    expect(threads.filter((t) => !t.other).map((t) => t.subject)).toEqual(["Payment issue"]);
  });
});
