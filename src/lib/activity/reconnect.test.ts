import { describe, expect, it } from "vitest";
import { addDays, reconnectFor, RECONNECT_WINDOW_DAYS } from "./reconnect";

// Lost Sep 20, 11 AM Pacific, resurface after 30 days: due Oct 20 to Oct 26.
const lostAt = "2026-09-20T18:00:00Z";
const at = (pacificNoon: string) => new Date(`${pacificNoon}T19:00:00Z`);
const run = (now: Date, extra: Partial<Parameters<typeof reconnectFor>[0]> = {}) => reconnectFor({ lostAt, resurfaceAfterDays: 30, mark: null, now, ...extra });

describe("reconnectFor", () => {
  it("only for lost deals with a resurface period", () => {
    expect(run(at("2026-10-01"), { resurfaceAfterDays: null })).toBeNull();
    expect(run(at("2026-10-01"), { lostAt: null })).toBeNull();
    expect(run(at("2026-10-01"), { resurfaceAfterDays: 0 })).toBeNull();
  });

  it("upcoming until the resurface day, counting Pacific days", () => {
    expect(run(at("2026-10-01"))).toMatchObject({ lostOn: "2026-09-20", resurfaceOn: "2026-10-20", state: "upcoming", days: 19 });
    expect(run(at("2026-10-19"))).toMatchObject({ state: "upcoming", days: 1 });
  });

  it(`due for ${RECONNECT_WINDOW_DAYS} days from the resurface day, then gone`, () => {
    expect(run(at("2026-10-20"))).toMatchObject({ state: "due", days: 7, dueUntil: "2026-10-26" });
    expect(run(at("2026-10-26"))).toMatchObject({ state: "due", days: 1 });
    expect(run(at("2026-10-27"))).toMatchObject({ state: "expired" });
  });

  it("the resurface day starts at Pacific midnight, not UTC", () => {
    // 11 PM Pacific on Oct 19 is already Oct 20 in UTC, but still upcoming.
    expect(run(new Date("2026-10-20T06:00:00Z"))).toMatchObject({ state: "upcoming", days: 1 });
    expect(run(new Date("2026-10-20T07:30:00Z"))).toMatchObject({ state: "due" });
  });

  it("a deal lost late in the evening counts from its Pacific day", () => {
    // 11:30 PM Pacific on Sep 30 is Oct 1 in UTC.
    expect(reconnectFor({ lostAt: "2026-10-01T06:30:00Z", resurfaceAfterDays: 1, mark: null, now: at("2026-10-01") })).toMatchObject({ lostOn: "2026-09-30", resurfaceOn: "2026-10-01", state: "due" });
  });

  it("marked reconnected: done, whatever the date", () => {
    const mark = { by: "Divya", at: "2026-10-21T17:00:00Z" };
    expect(run(at("2026-10-21"), { mark })).toMatchObject({ state: "reconnected", reconnected: mark });
    expect(run(at("2027-01-01"), { mark })).toMatchObject({ state: "reconnected" });
  });
});

describe("addDays", () => {
  it("crosses month and year ends", () => {
    expect(addDays("2026-09-20", 30)).toBe("2026-10-20");
    expect(addDays("2026-12-25", 10)).toBe("2027-01-04");
  });
});
