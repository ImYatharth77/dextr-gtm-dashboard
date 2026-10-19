import { describe, expect, it } from "vitest";
import { DEFAULT_RIGOR } from "@/lib/settings";
import { attentionQueue, fixesFor, urgency, type AttentionInput } from "./attention";

const deal = (d: Partial<AttentionInput>): AttentionInput => ({
  id: 1,
  name: "Harbor Inn",
  open: true,
  owner: "Rep One",
  stageLabel: "Demo Held",
  acv: 3600,
  daysSinceTouch: 2,
  touchLevel: 0,
  daysInStage: 3,
  flags: [],
  pushed: false,
  ...d,
});

describe("fixesFor", () => {
  it("says what to do, most urgent first", () => {
    const fixes = fixesFor(deal({ flags: ["no_amount", "past_due", "no_follow_up_after_demo"] }), DEFAULT_RIGOR);
    expect(fixes.map((f) => f.flag)).toEqual(["no_follow_up_after_demo", "past_due", "no_amount"]);
    expect(fixes[2].fix).toBe("No amount. Add the monthly fee in HubSpot so it counts in the forecast.");
  });

  it("uses the deal's own numbers", () => {
    const [touch] = fixesFor(deal({ flags: ["no_recent_touch"], daysSinceTouch: 9, touchLevel: 2 }), DEFAULT_RIGOR);
    expect(touch).toMatchObject({ level: 2, fix: "No call, email or meeting for 9 days. Get in touch." });
    const [stuck] = fixesFor(deal({ flags: ["stuck"], daysInStage: 12, stageLabel: "Negotiations" }), DEFAULT_RIGOR);
    expect(stuck.fix).toBe("In Negotiations for 12 days. Move it on, or mark it lost.");
    const [never] = fixesFor(deal({ flags: ["no_recent_touch"], daysSinceTouch: null, touchLevel: 3 }), DEFAULT_RIGOR);
    expect(never).toMatchObject({ level: 3, fix: "Never contacted. Call or email them and log it in HubSpot." });
  });

  it("skips a warning it doesn't know instead of breaking", () => {
    const fixes = fixesFor(deal({ flags: ["no_next_step" as never, "stuck"] }), DEFAULT_RIGOR);
    expect(fixes.map((f) => f.flag)).toEqual(["stuck"]);
    expect(attentionQueue([deal({ flags: ["no_next_step" as never] })], DEFAULT_RIGOR)).toEqual([]);
  });

  it("a deal marked pushed isn't nagged about timing, but still about the rest", () => {
    const fixes = fixesFor(deal({ pushed: true, flags: ["stuck", "past_due", "no_amount"] }), DEFAULT_RIGOR);
    expect(fixes.map((f) => f.flag)).toEqual(["no_amount"]);
  });
});

describe("urgency", () => {
  it("a longer silence weighs more", () => {
    const amber = fixesFor(deal({ flags: ["no_recent_touch"], daysSinceTouch: 4, touchLevel: 1 }), DEFAULT_RIGOR);
    const red = fixesFor(deal({ flags: ["no_recent_touch"], daysSinceTouch: 20, touchLevel: 3 }), DEFAULT_RIGOR);
    expect(urgency(red)).toBeGreaterThan(urgency(amber));
  });
});

describe("attentionQueue", () => {
  it("only open deals with warnings, grouped by owner, busiest owner first", () => {
    const q = attentionQueue(
      [
        deal({ id: 1, owner: "Rep One", flags: ["no_amount"] }),
        deal({ id: 2, owner: "Rep Two", flags: ["no_amount"] }),
        deal({ id: 3, owner: "Rep Two", flags: ["stuck"] }),
        deal({ id: 4, owner: "Rep Two", flags: [] }), // nothing to do
        deal({ id: 5, owner: "Rep Two", flags: ["no_amount"], open: false }), // closed
        deal({ id: 6, owner: "Rep Three", flags: ["stuck"], pushed: true }), // excused
      ],
      DEFAULT_RIGOR,
    );
    expect(q.map((g) => [g.owner, g.deals.map((d) => d.deal.id)])).toEqual([
      ["Rep Two", [3, 2]],
      ["Rep One", [1]],
    ]);
  });

  it("within an owner: most urgent, then biggest, then longest untouched", () => {
    const q = attentionQueue(
      [
        deal({ id: 1, name: "Small", acv: 1200, flags: ["no_amount"] }),
        deal({ id: 2, name: "Big", acv: 9600, flags: ["no_amount"] }),
        deal({ id: 3, name: "Urgent", acv: 100, flags: ["no_follow_up_after_demo"] }),
        deal({ id: 4, name: "Big, quiet", acv: 9600, daysSinceTouch: 6, flags: ["no_amount"] }),
      ],
      DEFAULT_RIGOR,
    );
    expect(q[0].deals.map((d) => d.deal.name)).toEqual(["Urgent", "Big, quiet", "Big", "Small"]);
  });
});
