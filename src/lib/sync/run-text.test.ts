import { describe, expect, it } from "vitest";
import { runSummary, runTook } from "./run-text";

describe("runSummary", () => {
  it("names what changed, singular or plural, in a fixed order", () => {
    expect(runSummary({ call: 3, deal: 1, contact: 1200 })).toBe("1 deal, 1,200 contacts, 3 calls updated");
  });
  it("keeps counts it doesn't know rather than hiding them", () => {
    expect(runSummary({ deal: 2, archived_found: 4 })).toBe("2 deals, archived found 4 updated");
  });
  it("nothing changed", () => {
    expect(runSummary({ deal: 0 })).toBe("No changes");
    expect(runSummary(null)).toBe("No changes");
  });
});

describe("runTook", () => {
  it("seconds, then minutes and seconds", () => {
    expect(runTook({ started_at: "2026-10-19T10:00:00Z", finished_at: "2026-10-19T10:00:42Z" })).toBe("42s");
    expect(runTook({ started_at: "2026-10-19T10:00:00Z", finished_at: "2026-10-19T10:03:05Z" })).toBe("3m 05s");
    expect(runTook({ started_at: "2026-10-19T10:00:00Z", finished_at: null })).toBe("");
  });
});
