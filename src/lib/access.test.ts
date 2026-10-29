import { describe, expect, it } from "vitest";
import { ASSIGNABLE, landingPath, NO_ACCESS_PATH, parseSections, sectionNames, sectionsFor } from "./access";

describe("sectionsFor", () => {
  it("gives admins every section, Home included, whatever is stored", () => {
    expect(sectionsFor({ role: "admin", sections: [] })).toEqual(["company", "sales", "delivery", "customers"]);
  });
  it("gives members only what was ticked, in nav order", () => {
    expect(sectionsFor({ role: "member", sections: ["delivery"] })).toEqual(["delivery"]);
    expect(sectionsFor({ role: "member", sections: ["delivery", "sales"] })).toEqual(["sales", "delivery"]);
  });
  it("never gives a member Home, and ignores unknown sections", () => {
    expect(sectionsFor({ role: "member", sections: ["company", "customers"] })).toEqual(["customers"]);
    expect(sectionsFor({ role: "member", sections: ["finance"] })).toEqual([]);
    expect(sectionsFor({ role: "member", sections: null })).toEqual([]);
  });
});

describe("landingPath", () => {
  it("sends people to their first section", () => {
    expect(landingPath(["company", "sales"])).toBe("/");
    expect(landingPath(["sales", "delivery"])).toBe("/gtm");
    expect(landingPath(["delivery"])).toBe("/onboarding");
    expect(landingPath(["customers"])).toBe("/customers");
    expect(landingPath([])).toBe(NO_ACCESS_PATH);
  });
});

describe("parseSections", () => {
  it("keeps tickable sections once, in order", () => {
    expect(parseSections(["delivery", "sales", "delivery", "admin", "company", 3])).toEqual(["sales", "delivery"]);
  });
  it("offers GTM, Onboarding and Customer success to tick", () => {
    expect(ASSIGNABLE.map((s) => s.label)).toEqual(["GTM", "Onboarding", "Customer success"]);
  });
});

describe("sectionNames", () => {
  it("reads naturally", () => {
    expect(sectionNames(["sales", "delivery"])).toBe("GTM and Onboarding");
    expect(sectionNames(["sales", "delivery", "customers"])).toBe("GTM, Onboarding and Customer success");
    expect(sectionNames(["delivery"])).toBe("Onboarding");
    expect(sectionNames([])).toBe("Nothing yet");
  });
});
