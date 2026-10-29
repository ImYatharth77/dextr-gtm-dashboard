import { describe, expect, it } from "vitest";
import { runTool, TOOLS, toolsFor } from "./tools";

describe("tools by section", () => {
  it("gives each section only its own tools", () => {
    expect(toolsFor(["delivery"]).map((t) => t.name)).toEqual(["delivery"]);
    expect(toolsFor(["customers"]).map((t) => t.name)).toEqual(["customers"]);
    expect(toolsFor(["sales"]).map((t) => t.name)).not.toContain("delivery");
    expect(toolsFor(["company"]).map((t) => t.name)).toEqual(["company"]);
    expect(toolsFor(["company", "sales", "delivery", "customers"])).toHaveLength(TOOLS.length);
    expect(toolsFor([])).toEqual([]);
  });
  it("refuses a tool from a section the person can't see", async () => {
    const out = await runTool("forecast", {}, { db: null as never, now: new Date(), sections: ["delivery"] });
    expect(out).toEqual({ error: "This person doesn't have access to that section." });
  });
});
