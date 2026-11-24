import { describe, expect, it } from "vitest";
import { csProperties, csStartProblem, firstCsStage, suggestedCsName } from "./cs-deal";

describe("suggestedCsName", () => {
  it("swaps Onboarding for Customer Success, or adds it", () => {
    expect(suggestedCsName("Harbor Inn – Onboarding")).toBe("Harbor Inn – Customer Success");
    expect(suggestedCsName("Harbor Inn - onboarding ")).toBe("Harbor Inn – Customer Success");
    expect(suggestedCsName("Glen Echo Resort")).toBe("Glen Echo Resort – Customer Success");
  });
});

describe("firstCsStage", () => {
  it("is the CS Pipeline's first open stage", () => {
    const stages = [
      { id: "req", pipeline_id: "2643252954", display_order: 0, is_closed: false },
      { id: "risk", pipeline_id: "2660655830", display_order: 1, is_closed: false },
      { id: "active", pipeline_id: "2660655830", display_order: 0, is_closed: false },
      { id: "churned", pipeline_id: "2660655830", display_order: -1, is_closed: true },
    ];
    expect(firstCsStage(stages)).toBe("active");
    expect(firstCsStage([])).toBeNull();
  });
});

describe("csProperties", () => {
  it("sets the CS Pipeline, the owner and Live since, with no Amount", () => {
    expect(csProperties({ name: "Harbor Inn – Customer Success", ownerId: 42, stageId: "active", liveSince: "2026-11-20" })).toEqual({
      dealname: "Harbor Inn – Customer Success",
      pipeline: "2660655830",
      dealstage: "active",
      hubspot_owner_id: "42",
      cs_live_since: "2026-11-20",
    });
  });
});

describe("csStartProblem", () => {
  const owners = new Set([42]);
  const ok = { onboardingId: 1, ownerId: 42, name: "Harbor Inn – Customer Success", liveSince: "2026-11-20" };
  it("needs an onboarding deal, an active owner, a name and a real past date", () => {
    expect(csStartProblem(ok, owners, "2026-11-24")).toBeNull();
    expect(csStartProblem({ ...ok, liveSince: "2026-11-24" }, owners, "2026-11-24")).toBeNull();
    expect(csStartProblem({ ...ok, onboardingId: 0 }, owners, "2026-11-24")).toBe("Unknown onboarding deal.");
    expect(csStartProblem({ ...ok, ownerId: 7 }, owners, "2026-11-24")).toBe("Choose who owns the customer.");
    expect(csStartProblem({ ...ok, name: "  " }, owners, "2026-11-24")).toBe("Give the CS deal a name.");
    expect(csStartProblem({ ...ok, name: "x".repeat(201) }, owners, "2026-11-24")).toContain("under 200");
    expect(csStartProblem({ ...ok, liveSince: "2026-02-30" }, owners, "2026-11-24")).toBe("Pick the date the customer went live.");
    expect(csStartProblem({ ...ok, liveSince: "" }, owners, "2026-11-24")).toBe("Pick the date the customer went live.");
    expect(csStartProblem({ ...ok, liveSince: "2026-11-25" }, owners, "2026-11-24")).toBe("Live since can't be in the future.");
  });
});
