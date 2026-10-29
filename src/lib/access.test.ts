import { describe, expect, it } from "vitest";
import { landingPath, NO_ACCESS_PATH, parseSections, sectionNames, sectionsFor } from "./access";

describe("sectionsFor", () => {
  it("gives admins every section, whatever is stored", () => {
    expect(sectionsFor({ role: "admin", sections: [] })).toEqual(["company", "sales", "delivery", "customers"]);
  });
  it("gives members only what was ticked, in nav order", () => {
    expect(sectionsFor({ role: "member", sections: ["delivery"] })).toEqual(["delivery"]);
    expect(sectionsFor({ role: "member", sections: ["delivery", "sales"] })).toEqual(["sales", "delivery"]);
  });
  it("ignores sections that aren't built yet and copes with none", () => {
    expect(sectionsFor({ role: "member", sections: ["finance"] })).toEqual([]);
    expect(sectionsFor({ role: "member", sections: null })).toEqual([]);
  });
});

describe("landingPath", () => {
  it("sends people to their first section", () => {
    expect(landingPath(["sales", "delivery"])).toBe("/");
    expect(landingPath(["delivery"])).toBe("/delivery");
    expect(landingPath(["customers"])).toBe("/customers");
    expect(landingPath(["company", "sales"])).toBe("/company");
    expect(landingPath([])).toBe(NO_ACCESS_PATH);
  });
});

describe("parseSections", () => {
  it("keeps known sections once, in order", () => {
    expect(parseSections(["delivery", "sales", "delivery", "admin", 3])).toEqual(["sales", "delivery"]);
  });
});

describe("sectionNames", () => {
  it("reads naturally", () => {
    expect(sectionNames(["sales", "delivery"])).toBe("Sales and Delivery");
    expect(sectionNames(["sales", "delivery", "customers"])).toBe("Sales, Delivery and Customers");
    expect(sectionNames(["delivery"])).toBe("Delivery");
    expect(sectionNames([])).toBe("Nothing yet");
  });
});
