import { describe, expect, it } from "vitest";
import { buildResults, likePattern, type SearchInput } from "./build";

const company = (id: number, name: string) => ({ id, name, domain: null, city: null, state: null });

const input = (over: Partial<SearchInput>): SearchInput => ({
  companies: [],
  contactCompanies: [],
  deals: [],
  companyDeals: [],
  moreCompanies: [],
  kinds: ["sales", "onboarding", "cs"],
  admin: true,
  ...over,
});

describe("buildResults", () => {
  it("finds accounts by their name, a deal or a contact, saying why", () => {
    const out = buildResults(
      input({
        companies: [company(1, "Harbor Inn")],
        deals: [{ id: 10, name: "Pine Lodge - Dana", kind: "sales", companyIds: [2] }],
        contactCompanies: [{ companyId: 3, contact: "Dana Harbor" }],
        moreCompanies: [company(2, "Pine Lodge"), company(3, "Bay Hotel")],
        companyDeals: [{ id: 10, name: "Pine Lodge - Dana", kind: "sales", companyIds: [2] }],
      }),
    );
    // Pine Lodge has a deal, so it comes first; then own-name matches.
    expect(out.accounts.map((a) => [a.name, a.why])).toEqual([
      ["Pine Lodge", "Deal: Pine Lodge - Dana"],
      ["Harbor Inn", null],
      ["Bay Hotel", "Contact: Dana Harbor"],
    ]);
    expect(out.accounts.find((a) => a.id === 2)!.deals).toEqual([{ kind: "sales", count: 1 }]);
  });

  it("only shows a member the accounts and deals in their sections", () => {
    const companyDeals = [
      { id: 10, name: "Harbor sale", kind: "sales" as const, companyIds: [1] },
      { id: 20, name: "Harbor CS", kind: "cs" as const, companyIds: [1] },
      { id: 30, name: "Pine sale", kind: "sales" as const, companyIds: [2] },
    ];
    const out = buildResults(
      input({
        admin: false,
        kinds: ["cs"],
        companies: [company(1, "Harbor Inn"), company(2, "Pine Lodge"), company(3, "Empty Co")],
        companyDeals,
        deals: [
          { id: 40, name: "Lone sale", kind: "sales", companyIds: [] },
          { id: 50, name: "Lone CS", kind: "cs", companyIds: [] },
        ],
      }),
    );
    expect(out.accounts.map((a) => [a.name, a.deals])).toEqual([["Harbor Inn", [{ kind: "cs", count: 1 }]]]);
    expect(out.deals.map((d) => d.name)).toEqual(["Lone CS"]);
  });

  it("shows admins accounts with no deals too, after the ones with deals", () => {
    const out = buildResults(input({ companies: [company(3, "Aardvark Co"), company(4, "Zephyr Inn")], companyDeals: [{ id: 9, name: "Zephyr sale", kind: "sales", companyIds: [4] }] }));
    expect(out.accounts.map((a) => a.name)).toEqual(["Zephyr Inn", "Aardvark Co"]);
  });
});

describe("likePattern", () => {
  it("escapes wildcards and needs two characters", () => {
    expect(likePattern(" ha ")).toBe("%ha%");
    expect(likePattern("50%_off\\")).toBe("%50\\%\\_off\\\\%");
    expect(likePattern("h")).toBeNull();
  });
});
