import { describe, expect, it } from "vitest";
import { buildCompany, SALES_ATTENTION_LIMIT, type BuildInput, type CustomerInput, type SaleInput } from "./build";

const NOW = new Date("2026-10-29T19:00:00Z"); // Oct 29, Pacific

const sale = (over: Partial<SaleInput>): SaleInput => ({ id: 1, name: "Deal", status: "won", amount: 500, expansion: false, wonAt: "2026-09-10T17:00:00Z", companyIds: [], ...over });
const customer = (over: Partial<CustomerInput>): CustomerInput => ({ id: 100, name: "Customer", churned: false, atRisk: false, amount: 500, churnedAt: null, companyId: null, onboardingDealId: null, owner: "Sydnie", warnings: [], ...over });

const input = (over: Partial<BuildInput>): BuildInput => ({
  sales: [],
  projects: [],
  wonWaiting: [],
  customers: [],
  handedWaiting: [],
  forecast: { closed: 12000, expected: 30000, target: 60000 },
  salesAttention: [],
  now: NOW,
  ...over,
});

describe("buildCompany money", () => {
  it("adds up live MRR from current customers' CS deals, noting ones without an Amount", () => {
    const { money } = buildCompany(input({ customers: [customer({ id: 1, amount: 400 }), customer({ id: 2, amount: null }), customer({ id: 3, amount: 900, churned: true })] }));
    expect(money).toMatchObject({ liveMrr: 400, liveCustomers: 2, liveWithoutAmount: 1 });
  });

  it("counts won new business as contracted until its customer is live, through onboarding or a shared company", () => {
    const sales = [
      sale({ id: 1, amount: 300 }), // nothing yet: contracted
      sale({ id: 2, amount: 400 }), // live through its onboarding deal
      sale({ id: 3, amount: 500, companyIds: [77] }), // live through the company
      sale({ id: 4, amount: 600, companyIds: [88] }), // its customer churned: not contracted
      sale({ id: 5, amount: 700, expansion: true }), // an upsell: never contracted-not-live
      sale({ id: 6, amount: null }), // contracted, no amount
      sale({ id: 7, status: "open", amount: 800 }),
    ];
    const { money } = buildCompany(
      input({
        sales,
        projects: [{ id: 20, name: "P", done: true, salesDealId: 2, deliveryOwner: null, warnings: [] }],
        customers: [customer({ id: 101, onboardingDealId: 20 }), customer({ id: 102, companyId: 77 }), customer({ id: 103, companyId: 88, churned: true })],
      }),
    );
    expect(money).toMatchObject({ contractedMrr: 300, contractedDeals: 2, contractedWithoutAmount: 1 });
  });

  it("works out net new this month as new plus expansion minus churned", () => {
    const { money } = buildCompany(
      input({
        sales: [
          sale({ id: 1, amount: 300, wonAt: "2026-10-05T17:00:00Z" }),
          sale({ id: 2, amount: 200, wonAt: "2026-10-20T17:00:00Z", expansion: true }),
          sale({ id: 3, amount: 999, wonAt: "2026-09-30T17:00:00Z" }), // last month
          sale({ id: 4, amount: 50, wonAt: "2026-11-01T06:00:00Z" }), // Oct 31 in Pacific
        ],
        customers: [customer({ id: 1, churned: true, amount: 150, churnedAt: "2026-10-12T17:00:00Z" }), customer({ id: 2, churned: true, amount: 999, churnedAt: "2026-08-01T17:00:00Z" })],
      }),
    );
    expect(money.netNew).toEqual({ newMrr: 350, expansionMrr: 200, churnedMrr: 150, net: 400, newDeals: 2, expansionDeals: 1, churnedCustomers: 1 });
  });
});

describe("buildCompany lifecycle and attention", () => {
  it("counts where everything is, flagging the hand-off gaps and at-risk customers", () => {
    const { lifecycle } = buildCompany(
      input({
        sales: [sale({ id: 1, status: "open", amount: 100 }), sale({ id: 2, status: "open", amount: 200 }), sale({ id: 3, status: "lost" })],
        projects: [
          { id: 20, name: "A", done: false, salesDealId: null, deliveryOwner: null, warnings: [] },
          { id: 21, name: "B", done: true, salesDealId: null, deliveryOwner: null, warnings: [] },
        ],
        wonWaiting: [{ id: 9, name: "W", owner: null, daysSinceWon: 4 }],
        customers: [customer({ id: 1, amount: 300 }), customer({ id: 2, amount: 200, atRisk: true }), customer({ id: 3, churned: true })],
      }),
    );
    expect(lifecycle.map((s) => [s.key, s.count, s.mrr, !!s.warn])).toEqual([
      ["pipeline", 2, 300, false],
      ["won_waiting", 1, null, true],
      ["onboarding", 1, null, false],
      ["handed_waiting", 0, null, false],
      ["live", 2, 500, false],
      ["at_risk", 1, 200, true],
    ]);
  });

  it("lists customers, then delivery, then the most urgent sales deals", () => {
    const salesAttention = Array.from({ length: SALES_ATTENTION_LIMIT + 3 }, (_, i) => ({ id: i, name: `S${i}`, owner: "Raghu", issues: ["Stale"], level: (i === 0 ? 2 : 3) as 2 | 3, urgency: i }));
    const { attention } = buildCompany(
      input({
        projects: [
          { id: 20, name: "P late", done: false, salesDealId: null, deliveryOwner: "Nihal", warnings: ["Past target date"] },
          { id: 21, name: "P done", done: true, salesDealId: null, deliveryOwner: null, warnings: ["Quiet"] },
        ],
        customers: [customer({ id: 1, name: "C risk", warnings: ["At risk"] }), customer({ id: 2, name: "C gone", churned: true, warnings: ["At risk"] })],
        salesAttention,
      }),
    );
    expect(attention.slice(0, 2).map((a) => [a.team, a.name])).toEqual([
      ["customers", "C risk"],
      ["delivery", "P late"],
    ]);
    const sales = attention.filter((a) => a.team === "sales");
    expect(sales).toHaveLength(SALES_ATTENTION_LIMIT);
    expect(sales[0].name).toBe(`S${SALES_ATTENTION_LIMIT + 2}`); // most urgent first
    expect(sales.some((s) => s.name === "S0")).toBe(false); // not urgent
  });
});
