import { describe, expect, it } from "vitest";
import {
  customRange,
  previousRange,
  formatPacificDateTime,
  formatPacificStamp,
  pacificDateKey,
  pacificDaysBetween,
  pacificMidnight,
  pacificMonthKey,
  periodRange,
  workingDaysWindowStart,
} from "./pacific";

const iso = (d: Date) => d.toISOString();

describe("pacificDateKey", () => {
  it("puts a call made from India in the morning on the previous Pacific day", () => {
    // 9:00 AM in India on Oct 16 is 8:30 PM Pacific on Oct 15.
    expect(pacificDateKey("2026-10-16T09:00:00+05:30")).toBe("2026-10-15");
  });

  it("uses Pacific midnight, not UTC midnight", () => {
    // 11:30 PM PDT Oct 15 is already Oct 16 in UTC.
    expect(pacificDateKey("2026-10-16T06:30:00Z")).toBe("2026-10-15");
    expect(pacificDateKey("2026-10-16T07:00:00Z")).toBe("2026-10-16");
  });

  it("keeps 11:30 PM on Oct 31 in October", () => {
    expect(pacificMonthKey("2026-11-01T06:30:00Z")).toBe("2026-10");
    expect(pacificMonthKey("2026-11-01T07:00:00Z")).toBe("2026-11");
  });

  it("rejects invalid input", () => {
    expect(() => pacificDateKey("not a date")).toThrow();
  });
});

describe("pacificMidnight", () => {
  it("is 07:00 UTC during daylight time and 08:00 UTC during standard time", () => {
    expect(iso(pacificMidnight("2026-10-16"))).toBe("2026-10-16T07:00:00.000Z");
    expect(iso(pacificMidnight("2026-11-02"))).toBe("2026-11-02T08:00:00.000Z");
  });

  it("handles the morning daylight saving ends (Nov 1, 2026)", () => {
    expect(iso(pacificMidnight("2026-11-01"))).toBe("2026-11-01T07:00:00.000Z");
  });

  it("rejects bad dates", () => {
    expect(() => pacificMidnight("2026-02-30")).toThrow();
    expect(() => pacificMidnight("10/16/2026")).toThrow();
  });
});

describe("periodRange", () => {
  const now = new Date("2026-10-16T13:42:00Z"); // Fri Oct 16, 6:42 AM PDT

  it("today runs Pacific midnight to midnight", () => {
    const r = periodRange("today", now);
    expect(iso(r.start)).toBe("2026-10-16T07:00:00.000Z");
    expect(iso(r.end)).toBe("2026-10-17T07:00:00.000Z");
  });

  it("this week runs Sunday to Saturday", () => {
    const r = periodRange("week", now);
    expect(iso(r.start)).toBe("2026-10-11T07:00:00.000Z"); // Sun Oct 11
    expect(iso(r.end)).toBe("2026-10-18T07:00:00.000Z"); // Sun Oct 18
  });

  it("a Sunday starts its own week and a Saturday ends it", () => {
    const sunday = periodRange("week", new Date("2026-10-18T07:00:00Z"));
    expect(iso(sunday.start)).toBe("2026-10-18T07:00:00.000Z");
    const saturdayNight = periodRange("week", new Date("2026-10-18T06:59:59Z"));
    expect(iso(saturdayNight.start)).toBe("2026-10-11T07:00:00.000Z");
  });

  it("this month runs to Pacific midnight on the 1st", () => {
    const r = periodRange("month", now);
    expect(iso(r.start)).toBe("2026-10-01T07:00:00.000Z");
    expect(iso(r.end)).toBe("2026-11-01T07:00:00.000Z");
  });

  it("the day daylight saving ends is 25 hours long", () => {
    const r = periodRange("today", new Date("2026-11-01T12:00:00Z"));
    expect(iso(r.start)).toBe("2026-11-01T07:00:00.000Z");
    expect(iso(r.end)).toBe("2026-11-02T08:00:00.000Z");
    expect((r.end.getTime() - r.start.getTime()) / 3_600_000).toBe(25);
  });

  it("the day daylight saving starts is 23 hours long", () => {
    const r = periodRange("today", new Date("2026-03-08T20:00:00Z"));
    expect((r.end.getTime() - r.start.getTime()) / 3_600_000).toBe(23);
  });

  it("the week that crosses the clock change still starts on Sunday midnight", () => {
    const r = periodRange("week", new Date("2026-11-04T20:00:00Z")); // Wed Nov 4
    expect(iso(r.start)).toBe("2026-11-01T07:00:00.000Z");
    expect(iso(r.end)).toBe("2026-11-08T08:00:00.000Z");
  });

  it("November starts at PDT midnight and ends at PST midnight", () => {
    const r = periodRange("month", new Date("2026-11-15T20:00:00Z"));
    expect(iso(r.start)).toBe("2026-11-01T07:00:00.000Z");
    expect(iso(r.end)).toBe("2026-12-01T08:00:00.000Z");
  });

  it("ranges are half-open: one ends exactly where the next begins", () => {
    const r = periodRange("today", now);
    expect(periodRange("today", r.end).start.getTime()).toBe(r.end.getTime());
  });
});

describe("pacificDaysBetween", () => {
  it("counts Pacific calendar days, not 24-hour blocks", () => {
    // 11:59 PM Oct 15 to 12:01 AM Oct 16, Pacific.
    expect(pacificDaysBetween("2026-10-16T06:59:00Z", "2026-10-16T07:01:00Z")).toBe(1);
    expect(pacificDaysBetween("2026-10-16T07:01:00Z", "2026-10-17T06:59:00Z")).toBe(0);
  });

  it("matches the GTM Status sheet's days in stage", () => {
    // Sheet: entered Sep 22, as of Oct 14 -> 22 days. Sep 14 -> 30 days.
    const asOf = pacificMidnight("2026-10-14");
    expect(pacificDaysBetween(pacificMidnight("2026-09-22"), asOf)).toBe(22);
    expect(pacificDaysBetween(pacificMidnight("2026-09-14"), asOf)).toBe(30);
    expect(pacificDaysBetween(pacificMidnight("2026-10-13"), asOf)).toBe(1);
  });

  it("is not thrown off by the clock change", () => {
    expect(pacificDaysBetween(pacificMidnight("2026-10-31"), pacificMidnight("2026-11-02"))).toBe(2);
  });
});

describe("formatting", () => {
  it("formats like the mockups", () => {
    expect(formatPacificStamp("2026-10-16T13:42:00Z")).toBe("6:42 AM PT, Fri Oct 16");
    expect(formatPacificDateTime("2026-10-08T23:12:00Z")).toBe("Oct 8, 4:12 PM");
  });
});

describe("workingDaysWindowStart", () => {
  const iso = (d: Date) => d.toISOString();
  it("Friday: Wednesday to Friday", () => {
    expect(iso(workingDaysWindowStart(3, new Date("2026-10-16T20:00:00Z")))).toBe("2026-10-14T07:00:00.000Z");
  });
  it("Monday: back over the weekend to Thursday", () => {
    expect(iso(workingDaysWindowStart(3, new Date("2026-10-19T20:00:00Z")))).toBe("2026-10-15T07:00:00.000Z");
  });
  it("Sunday: Wednesday to Friday", () => {
    expect(iso(workingDaysWindowStart(3, new Date("2026-10-18T20:00:00Z")))).toBe("2026-10-14T07:00:00.000Z");
  });
  it("uses Pacific days: 8 PM Thursday Pacific is still Thursday", () => {
    // Fri 03:00 UTC = Thu 8 PM PDT, so the window is Tue to Thu.
    expect(iso(workingDaysWindowStart(3, new Date("2026-10-16T03:00:00Z")))).toBe("2026-10-13T07:00:00.000Z");
  });
});

describe("customRange", () => {
  it("covers whole Pacific days, both ends included", () => {
    const r = customRange("2026-10-01", "2026-10-10")!;
    expect(r.start.toISOString()).toBe("2026-10-01T07:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-10-11T07:00:00.000Z");
  });
  it("one day across the November daylight saving change is 25 hours", () => {
    const r = customRange("2026-11-01", "2026-11-01")!;
    expect(r.start.toISOString()).toBe("2026-11-01T07:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-11-02T08:00:00.000Z");
  });
  it("rejects missing, unreal, backwards and over-long ranges", () => {
    expect(customRange(undefined, "2026-10-10")).toBeNull();
    expect(customRange("2026-02-30", "2026-03-01")).toBeNull();
    expect(customRange("2026-10-10", "2026-10-01")).toBeNull();
    expect(customRange("2025-01-01", "2026-10-01")).toBeNull();
    expect(customRange("2025-10-02", "2026-10-02")).not.toBeNull(); // 366 days
    expect(customRange("abc", "2026-10-01")).toBeNull();
  });
});

describe("previousRange", () => {
  const now = new Date("2026-10-20T19:30:00Z"); // Tue Oct 20, 12:30 PM Pacific
  it("today so far vs the same weekday last week, to the same time", () => {
    const r = previousRange("today", periodRange("today", now), now);
    expect(r.start.toISOString()).toBe("2026-10-13T07:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-10-13T19:30:00.000Z");
  });
  it("this week so far vs last week to the same point", () => {
    const r = previousRange("week", periodRange("week", now), now);
    expect(r.start.toISOString()).toBe("2026-10-11T07:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-10-13T19:30:00.000Z");
  });
  it("this month so far vs last month to the same point, never into this month", () => {
    const r = previousRange("month", periodRange("month", now), now);
    expect(r.start.toISOString()).toBe("2026-09-01T07:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-09-20T19:30:00.000Z");
    const end31 = new Date("2026-03-31T19:00:00Z");
    const m = previousRange("month", periodRange("month", end31), end31);
    expect(m.end.getTime()).toBeLessThanOrEqual(periodRange("month", end31).start.getTime());
  });
  it("a custom range vs the same number of days just before it", () => {
    const c = customRange("2026-10-05", "2026-10-10")!;
    const r = previousRange("custom", c, now);
    expect(r.start.toISOString()).toBe("2026-09-29T07:00:00.000Z");
    expect(r.end.toISOString()).toBe(c.start.toISOString());
  });
});
