import { describe, expect, it } from "vitest";
import type { TimelineItem } from "@/lib/activity/account";
import { currentStatus, lifecycleDeals, mergeTimeline, type DealInput, type LifecycleDeal } from "./lifecycle";

const PIPELINES = { default: "sales", onb: "onboarding", cs: "cs" } as const;
const STAGES = [
  { id: "contractsent", label: "Contract Sent", is_closed: false },
  { id: "closedwon", label: "Closed Won", is_closed: true },
  { id: "closedlost", label: "Closed Lost", is_closed: true },
  { id: "build", label: "Agent build", is_closed: false },
  { id: "handed", label: "Handed to CS", is_closed: true },
  { id: "active", label: "Active", is_closed: false },
];
const NAMES = new Map([
  [3, "Raghu Ramdas"],
  [7, "Nihal Maharaj"],
  [9, "Sydnie Suskind"],
]);

const deal = (over: Partial<DealInput>): DealInput => ({ id: 1, name: "Harbor Inn", pipelineId: "default", stageId: "closedwon", ownerId: 3, deliveryOwnerId: null, closedById: null, amount: 500, createdAt: "2026-08-01T17:00:00Z", targetDate: null, liveSince: null, ...over });

describe("lifecycleDeals", () => {
  it("orders deals Sales, Onboarding, CS and fills in each pipeline's details", () => {
    const out = lifecycleDeals(
      [
        deal({ id: 3, name: "Harbor Inn CS", pipelineId: "cs", stageId: "active", ownerId: 9, amount: null, liveSince: "2026-10-01" }),
        deal({ id: 2, name: "Harbor Inn onboarding", pipelineId: "onb", stageId: "handed", deliveryOwnerId: 7, targetDate: "2026-09-30" }),
        deal({ id: 1 }),
        deal({ id: 4, name: "Other pipeline", pipelineId: "elsewhere" }),
      ],
      PIPELINES,
      STAGES,
      [
        { deal_id: 1, stage_id: "closedwon", entered_at: "2026-08-20T17:00:00Z" },
        { deal_id: 1, stage_id: "closedwon", entered_at: "2026-08-10T17:00:00Z" },
      ],
      NAMES,
    );
    expect(out.map((d) => [d.id, d.kind])).toEqual([
      [1, "sales"],
      [2, "onboarding"],
      [3, "cs"],
    ]);
    expect(out[0]).toMatchObject({ won: true, closed: true, owner: "Raghu Ramdas", acv: 6000, wonAt: "2026-08-20T17:00:00Z" });
    expect(out[1]).toMatchObject({ stageLabel: "Handed to CS", deliveryOwner: "Nihal Maharaj", targetDate: "2026-09-30", wonAt: null });
    expect(out[2]).toMatchObject({ owner: "Sydnie Suskind", liveSince: "2026-10-01", acv: null });
  });

  it("names who closed a won sales deal, and leaves it empty when Closed by isn't set", () => {
    const out = lifecycleDeals(
      [deal({ id: 1, closedById: 7 }), deal({ id: 2, createdAt: "2026-07-01T00:00:00Z" }), deal({ id: 3, stageId: "contractsent", closedById: 7, createdAt: "2026-06-01T00:00:00Z" })],
      PIPELINES,
      STAGES,
      [],
      NAMES,
    );
    expect(out.map((d) => [d.id, d.owner, d.closedBy])).toEqual([
      [1, "Raghu Ramdas", "Nihal Maharaj"],
      [2, "Raghu Ramdas", null],
      [3, "Raghu Ramdas", null],
    ]);
  });

  it("puts the newest deal first within a pipeline", () => {
    const out = lifecycleDeals([deal({ id: 1, createdAt: "2026-01-01T00:00:00Z" }), deal({ id: 2, createdAt: "2026-06-01T00:00:00Z" })], PIPELINES, STAGES, [], NAMES);
    expect(out.map((d) => d.id)).toEqual([2, 1]);
  });
});

const life = (over: Partial<LifecycleDeal>): LifecycleDeal => ({ id: 1, name: "Harbor Inn", kind: "sales", stageLabel: "Closed Won", closed: true, won: true, owner: null, deliveryOwner: null, closedBy: null, acv: null, wonAt: null, targetDate: null, liveSince: null, createdAt: null, ...over });

describe("currentStatus", () => {
  it("is the furthest pipeline reached", () => {
    expect(currentStatus([life({}), life({ id: 2, kind: "onboarding", stageLabel: "Agent build", closed: false, won: false })])).toEqual({ kind: "onboarding", stageLabel: "Agent build" });
    expect(currentStatus([life({ kind: "sales", stageLabel: "Contract Sent", closed: false, won: false })])).toEqual({ kind: "sales", stageLabel: "Contract Sent" });
  });
  it("prefers an open or won sales deal over a lost one", () => {
    expect(currentStatus([life({ id: 1, stageLabel: "Closed Lost", won: false }), life({ id: 2, stageLabel: "Closed Won" })])).toEqual({ kind: "sales", stageLabel: "Closed Won" });
  });
  it("is nothing without deals", () => {
    expect(currentStatus([])).toBeNull();
  });
});

const item = (key: string, at: string, over: Partial<TimelineItem> = {}): TimelineItem => ({ key, kind: "call", at, who: null, title: null, body: null, direction: null, status: null, durationMs: null, details: {}, ...over });

describe("mergeTimeline", () => {
  it("keeps one of each shared activity, labels stage changes by deal, newest first", () => {
    const out = mergeTimeline([
      { deal: life({ id: 1 }), activity: [item("call:5", "2026-08-02T00:00:00Z")], stages: [item("stage:a", "2026-08-20T00:00:00Z", { kind: "stage" })] },
      { deal: life({ id: 2, kind: "onboarding" }), activity: [item("call:5", "2026-08-02T00:00:00Z"), item("email:6", "2026-09-01T00:00:00Z")], stages: [item("stage:a", "2026-08-21T00:00:00Z", { kind: "stage" })] },
    ]);
    expect(out.map((i) => [i.key, i.dealLabel])).toEqual([
      ["email:6", undefined],
      ["2:stage:a", "onboarding deal"],
      ["1:stage:a", "sales deal"],
      ["call:5", undefined],
    ]);
  });

  it("names the deal when a pipeline has more than one", () => {
    const out = mergeTimeline([
      { deal: life({ id: 1, name: "First" }), activity: [], stages: [item("stage:a", "2026-01-01T00:00:00Z", { kind: "stage" })] },
      { deal: life({ id: 2, name: "Second" }), activity: [], stages: [item("stage:a", "2026-02-01T00:00:00Z", { kind: "stage" })] },
    ]);
    expect(out.map((i) => i.dealLabel)).toEqual(["sales deal Second", "sales deal First"]);
  });
});
