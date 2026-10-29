import { describe, expect, it } from "vitest";
import { buildCustomers, summarize, type BuildInput, type CustomerInput } from "./build";

const STAGES = [
  { id: "active", label: "Active", order: 0, closed: false },
  { id: "risk", label: "At risk", order: 1, closed: false },
  { id: "churned", label: "Churned", order: 2, closed: true },
];
const NOW = new Date("2026-10-29T19:00:00Z"); // Oct 29, Pacific

const blankAsks = { review: { status: null, askedOn: null }, testimonial: { status: null, askedOn: null }, upsell: { status: null, askedOn: null } };

const customer = (over: Partial<CustomerInput> = {}): CustomerInput => ({
  id: 1,
  name: "Harbor Inn",
  stageId: "active",
  ownerId: 9,
  liveSince: "2026-09-01",
  asks: blankAsks,
  ...over,
});

const input = (over: Partial<BuildInput> = {}): BuildInput => ({
  customers: [customer()],
  stages: STAGES,
  atRiskStageId: "risk",
  onboarding: [
    { id: 200, name: "Harbor Inn onboarding", stageId: "handed", deliveryOwnerId: 7 },
    { id: 201, name: "Pine Lodge onboarding", stageId: "handed", deliveryOwnerId: 7 },
    { id: 202, name: "Bay Hotel onboarding", stageId: "build", deliveryOwnerId: null },
  ],
  handedStageId: "handed",
  history: [
    { deal_id: 200, stage_id: "handed", entered_at: "2026-10-01T17:00:00Z" },
    { deal_id: 201, stage_id: "handed", entered_at: "2026-10-19T17:00:00Z" },
  ],
  links: [{ from_id: 1, to_type: "deal", to_id: 200 }],
  names: new Map([
    [7, "Nihal Maharaj"],
    [9, "Sydnie Suskind"],
  ]),
  now: NOW,
  ...over,
});

describe("buildCustomers", () => {
  it("builds a customer with its owner, stage and onboarding deal", () => {
    const [c] = buildCustomers(input()).customers;
    expect(c).toMatchObject({ id: 1, name: "Harbor Inn", stageLabel: "Active", churned: false, owner: "Sydnie Suskind", liveSince: "2026-09-01", companyId: null, onboardingDeal: { id: 200, name: "Harbor Inn onboarding" }, warnings: [] });
  });

  it("reads blank or unknown ask statuses as Not yet", () => {
    const [c] = buildCustomers(input({ customers: [customer({ asks: { ...blankAsks, upsell: { status: "maybe", askedOn: null } } })] })).customers;
    expect(c.asks.map((a) => [a.key, a.status])).toEqual([
      ["review", "not_yet"],
      ["testimonial", "not_yet"],
      ["upsell", "not_yet"],
    ]);
  });

  it("flags an ask still waiting after the follow-up window, not one answered", () => {
    const asks = { review: { status: "asked", askedOn: "2026-10-10" }, testimonial: { status: "done", askedOn: "2026-09-01" }, upsell: { status: "asked", askedOn: "2026-10-20" } };
    const [c] = buildCustomers(input({ customers: [customer({ asks })] })).customers;
    expect(c.asks.map((a) => [a.key, a.daysSinceAsked, a.overdue])).toEqual([
      ["review", 19, true],
      ["testimonial", 58, false],
      ["upsell", 9, false],
    ]);
    expect(c.warnings).toEqual(["follow_up"]);
  });

  it("flags at risk and missing owners, never churned customers", () => {
    const out = buildCustomers(input({ customers: [customer({ id: 1, stageId: "risk", ownerId: null }), customer({ id: 2, name: "Old Mill", stageId: "churned", ownerId: null })] })).customers;
    expect(out.find((c) => c.id === 1)!.warnings).toEqual(["at_risk", "no_owner"]);
    expect(out.find((c) => c.id === 2)!).toMatchObject({ churned: true, warnings: [] });
  });

  it("finds the onboarding deal through a shared company when not linked directly", () => {
    const links = [
      { from_id: 1, to_type: "company", to_id: 50 },
      { from_id: 201, to_type: "company", to_id: 50 },
    ];
    const [c] = buildCustomers(input({ links })).customers;
    expect(c.onboardingDeal).toEqual({ id: 201, name: "Pine Lodge onboarding" });
    expect(c.companyId).toBe(50);
  });

  it("skips customers in a stage the pipeline no longer has", () => {
    expect(buildCustomers(input({ customers: [customer({ stageId: "gone" })] })).customers).toEqual([]);
  });

  it("lists onboarding deals handed to CS with no customer yet, longest waiting first", () => {
    const { waiting } = buildCustomers(input({ customers: [] }));
    expect(waiting.map((w) => [w.id, w.daysSinceHanded, w.deliveryOwner])).toEqual([
      [200, 28, "Nihal Maharaj"],
      [201, 10, "Nihal Maharaj"],
    ]);
    expect(buildCustomers(input()).waiting.map((w) => w.id)).toEqual([201]);
  });

  it("puts customers needing attention first and churned ones last", () => {
    const out = buildCustomers(
      input({ customers: [customer({ id: 1, name: "Alpha", stageId: "churned" }), customer({ id: 2, name: "Bravo" }), customer({ id: 3, name: "Charlie", stageId: "risk" })] }),
    ).customers;
    expect(out.map((c) => c.name)).toEqual(["Charlie", "Bravo", "Alpha"]);
  });
});

describe("summarize", () => {
  it("counts stages, attention, waiting and asks for current customers", () => {
    const asks = { review: { status: "done", askedOn: null }, testimonial: { status: "asked", askedOn: "2026-10-01" }, upsell: { status: null, askedOn: null } };
    const { customers, waiting } = buildCustomers(input({ customers: [customer({ id: 1, asks }), customer({ id: 2, stageId: "churned", asks })] }));
    const s = summarize(customers, waiting, STAGES);
    expect(s.byStage.map((b) => [b.label, b.count])).toEqual([
      ["Active", 1],
      ["At risk", 0],
      ["Churned", 1],
    ]);
    expect(s).toMatchObject({ current: 1, needsAttention: 1, waiting: 1 });
    expect(s.asks.map((a) => [a.key, a.counts.done, a.counts.asked, a.counts.not_yet])).toEqual([
      ["review", 1, 0, 0],
      ["testimonial", 0, 1, 0],
      ["upsell", 0, 0, 1],
    ]);
  });
});
