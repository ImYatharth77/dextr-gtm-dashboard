import { describe, expect, it } from "vitest";
import { dateSpan, duration, money, monthEndLabel, monthName, percentOf, rate, shortDate } from "./format";

describe("format", () => {
  it("money rounds to whole dollars with separators", () => {
    expect(money(172_332.4)).toBe("$172,332");
    expect(money(0)).toBe("$0");
    expect(money(14_825.5)).toBe("$14,826");
    expect(money(-1200)).toBe("-$1,200");
  });

  it("percentOf matches the mockups and stays blank without a target", () => {
    expect(percentOf(1440, 36_000)).toBe("4%");
    expect(percentOf(237_600, 180_000)).toBe("132%");
    expect(percentOf(5, null)).toBe("");
    expect(percentOf(5, 0)).toBe("");
  });

  it("rate shows whole percentages, or one decimal", () => {
    expect(rate(0.25)).toBe("25%");
    expect(rate(1)).toBe("100%");
    expect(rate(1 / 3)).toBe("33.3%");
  });

  it("shortDate reads a calendar date without shifting it", () => {
    expect(shortDate("2026-09-28")).toBe("Sep 28");
    expect(shortDate("2026-10-01")).toBe("Oct 1");
    expect(shortDate(null)).toBe("");
  });

  it("month labels", () => {
    expect(monthName("2026-10")).toBe("October");
    expect(monthEndLabel("2026-10")).toBe("Oct 31");
    expect(monthEndLabel("2027-02")).toBe("Feb 28");
  });
});

describe("duration", () => {
  it("hours and minutes, minutes and seconds, or seconds", () => {
    expect(duration(0)).toBe("0s");
    expect(duration(45)).toBe("45s");
    expect(duration(870)).toBe("14m 30s");
    expect(duration(7500)).toBe("2h 05m");
    expect(duration(-5)).toBe("0s");
  });
});

describe("dateSpan", () => {
  it("one day, same year and across years", () => {
    expect(dateSpan("2026-10-01", "2026-10-01")).toBe("Oct 1, 2026");
    expect(dateSpan("2026-10-01", "2026-10-10")).toBe("Oct 1 – Oct 10, 2026");
    expect(dateSpan("2025-12-20", "2026-01-05")).toBe("Dec 20, 2025 – Jan 5, 2026");
  });
});
