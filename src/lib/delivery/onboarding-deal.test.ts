import { describe, expect, it } from "vitest";
import { firstStage, onboardingProperties, startProblem, suggestedName } from "./onboarding-deal";

describe("suggestedName", () => {
  it("uses the company's name, else the won deal's", () => {
    expect(suggestedName("Glen Echo Resort – Andrea Neumann", "Glen Echo Resort")).toBe("Glen Echo Resort – Onboarding");
    expect(suggestedName(" Gather Hospitality ", null)).toBe("Gather Hospitality – Onboarding");
  });
});

describe("firstStage", () => {
  it("is the Onboarding Pipeline's first open stage", () => {
    const stages = [
      { id: "closedwon", pipeline_id: "default", display_order: 0, is_closed: true },
      { id: "build", pipeline_id: "2643252954", display_order: 1, is_closed: false },
      { id: "req", pipeline_id: "2643252954", display_order: 0, is_closed: false },
      { id: "lost", pipeline_id: "2643252954", display_order: -1, is_closed: true },
    ];
    expect(firstStage(stages)).toBe("req");
    expect(firstStage([])).toBeNull();
  });
});

describe("onboardingProperties", () => {
  it("makes the chosen person Deal owner and Delivery owner, with no Amount", () => {
    expect(onboardingProperties({ name: "Harbor Inn – Onboarding", ownerId: 42, stageId: "req" })).toEqual({
      dealname: "Harbor Inn – Onboarding",
      pipeline: "2643252954",
      dealstage: "req",
      hubspot_owner_id: "42",
      delivery_owner: "42",
    });
  });
});

describe("startProblem", () => {
  const owners = new Set([42]);
  it("needs a won deal, an active owner and a name", () => {
    expect(startProblem({ saleId: 1, ownerId: 42, name: "Harbor Inn – Onboarding" }, owners)).toBeNull();
    expect(startProblem({ saleId: 0, ownerId: 42, name: "x" }, owners)).toBe("Unknown won deal.");
    expect(startProblem({ saleId: 1, ownerId: 7, name: "x" }, owners)).toBe("Choose who owns the onboarding.");
    expect(startProblem({ saleId: 1, ownerId: 42, name: "  " }, owners)).toBe("Give the onboarding deal a name.");
    expect(startProblem({ saleId: 1, ownerId: 42, name: "x".repeat(201) }, owners)).toMatch(/under 200/);
  });
});
