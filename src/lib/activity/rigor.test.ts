import { describe, expect, it } from "vitest";
import { DEFAULT_RIGOR } from "@/lib/settings";
import { rigorFor, type RigorInput } from "./rigor";

// Fri Oct 16, 2026, 10:00 AM Pacific.
const NOW = new Date("2026-10-16T17:00:00Z");

const base: RigorInput = {
  stage: "negotiations",
  amountMonthly: 300,
  enteredStageAt: "2026-10-13T17:00:00Z",
  latestDemoHeldAt: null,
  firstLateStageAt: "2026-10-01T17:00:00Z",
  nextStep: "Send contract",
  nextStepDate: "2026-10-20",
  nextActivityAt: null,
  nextMeetingAt: null,
  nextTaskAt: null,
  lastTouchAt: "2026-10-15T17:00:00Z",
  firstCallOrEmailAfterDemoAt: null,
};
const run = (d: Partial<RigorInput>) => rigorFor({ ...base, ...d }, DEFAULT_RIGOR, NOW);

describe("rigorFor", () => {
  it("a healthy open deal has no flags", () => {
    const r = run({});
    expect(r.flags).toEqual([]);
    expect(r.daysSinceTouch).toBe(1);
    expect(r.touchLevel).toBe(0);
    expect(r.nextStepLabel).toBe("Send contract, Oct 20");
  });

  describe("days since last touch (Pacific days) and warning levels 3 / 7 / 10", () => {
    it.each([
      ["2026-10-13T17:00:00Z", 3, 0, false],
      ["2026-10-12T17:00:00Z", 4, 1, true],
      ["2026-10-09T17:00:00Z", 7, 1, true],
      ["2026-10-08T17:00:00Z", 8, 2, true],
      ["2026-10-06T17:00:00Z", 10, 2, true],
      ["2026-10-05T17:00:00Z", 11, 3, true],
    ])("touched %s: %i days, level %i", (at, days, level, flagged) => {
      const r = run({ lastTouchAt: at });
      expect(r.daysSinceTouch).toBe(days);
      expect(r.touchLevel).toBe(level);
      expect(r.flags.includes("no_recent_touch")).toBe(flagged);
    });

    it("counts Pacific calendar days: 11:59 PM yesterday is 1 day", () => {
      expect(run({ lastTouchAt: "2026-10-16T06:59:00Z" }).daysSinceTouch).toBe(1);
    });

    it("never touched: red and flagged", () => {
      const r = run({ lastTouchAt: null });
      expect(r.daysSinceTouch).toBeNull();
      expect(r.touchLevel).toBe(3);
      expect(r.flags).toContain("no_recent_touch");
    });
  });

  describe("next step", () => {
    it("today's next step date still counts", () => {
      expect(run({ nextStepDate: "2026-10-16" }).nextStepLabel).toMatch(/, Oct 16$/);
    });
    it("a past next step date doesn't", () => {
      expect(run({ nextStepDate: "2026-10-15" }).nextStepLabel).toBeNull();
    });
    it("a future meeting, open task or HubSpot next activity counts", () => {
      expect(run({ nextStepDate: null, nextMeetingAt: "2026-10-20T16:00:00Z" }).nextStepLabel).toBe("Meeting Oct 20");
      expect(run({ nextStepDate: null, nextTaskAt: "2026-10-19T16:00:00Z" }).nextStepLabel).toBe("Task due Oct 19");
      expect(run({ nextStepDate: null, nextActivityAt: "2026-10-21T16:00:00Z" }).nextStepLabel).toBe("Activity Oct 21");
    });
    it("nothing scheduled", () => {
      const r = run({ nextStepDate: null, nextMeetingAt: "2026-10-01T16:00:00Z" });
      expect(r.nextStepLabel).toBeNull();
      // Shown as "None scheduled", but not a warning.
      expect(r.flags).not.toContain("no_next_step" as never);
    });
  });

  describe("follow-up after demo (24 hours)", () => {
    const demo = { stage: "demo_held" as const, latestDemoHeldAt: "2026-10-14T20:00:00Z", enteredStageAt: "2026-10-14T20:00:00Z" };
    it("flagged when no call or email followed within 24 hours", () => {
      expect(run({ ...demo, firstCallOrEmailAfterDemoAt: null }).flags).toContain("no_follow_up_after_demo");
      expect(run({ ...demo, firstCallOrEmailAfterDemoAt: "2026-10-15T21:00:00Z" }).flags).toContain("no_follow_up_after_demo");
    });
    it("fine when one followed within 24 hours", () => {
      expect(run({ ...demo, firstCallOrEmailAfterDemoAt: "2026-10-15T19:59:00Z" }).flags).not.toContain("no_follow_up_after_demo");
    });
    it("not flagged before the 24 hours are up", () => {
      expect(run({ ...demo, latestDemoHeldAt: "2026-10-16T10:00:00Z", firstCallOrEmailAfterDemoAt: null }).flags).not.toContain("no_follow_up_after_demo");
    });
    it("only applies while in Demo Held", () => {
      expect(run({ latestDemoHeldAt: "2026-10-01T10:00:00Z" }).flags).not.toContain("no_follow_up_after_demo");
    });
  });

  describe("stuck (more than 7 days in one stage) and past due (30 days after Demo Held)", () => {
    it("7 days is not stuck, 8 is", () => {
      expect(run({ enteredStageAt: "2026-10-09T17:00:00Z" }).flags).not.toContain("stuck");
      expect(run({ enteredStageAt: "2026-10-08T17:00:00Z" }).flags).toContain("stuck");
    });
    it("30 days after first reaching Demo Held is fine, 31 is past due", () => {
      expect(run({ firstLateStageAt: "2026-09-16T17:00:00Z" }).flags).not.toContain("past_due");
      expect(run({ firstLateStageAt: "2026-09-15T17:00:00Z" }).flags).toContain("past_due");
    });
    it("early stages are never past due", () => {
      expect(run({ stage: "qualified_opp", firstLateStageAt: null }).flags).not.toContain("past_due");
    });
  });

  it("no amount is flagged only at Demo Held or later", () => {
    expect(run({ amountMonthly: null }).flags).toContain("no_amount");
    expect(run({ stage: "demo_scheduled", amountMonthly: null }).flags).not.toContain("no_amount");
  });

  it("closed deals get no flags", () => {
    const r = run({ stage: "closed_won", lastTouchAt: null, nextStepDate: null, amountMonthly: null });
    expect(r.open).toBe(false);
    expect(r.flags).toEqual([]);
  });
});
