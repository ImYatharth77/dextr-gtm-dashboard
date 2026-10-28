import { describe, expect, it } from "vitest";
import { buildDelivery, summarize, type BuildInput, type ProjectInput } from "./build";

const STAGES = [
  { id: "req", label: "Requirement collection", order: 0, closed: false },
  { id: "build", label: "Agent build", order: 1, closed: false },
  { id: "live", label: "Go-live", order: 4, closed: false },
  { id: "cs", label: "Handed to CS", order: 6, closed: true },
];
const NOW = new Date("2026-10-28T19:00:00Z"); // Oct 28, Pacific

const project = (over: Partial<ProjectInput> = {}): ProjectInput => ({
  id: 1,
  name: "Harbor Inn",
  stageId: "build",
  deliveryOwnerId: 7,
  amount: null,
  createdAt: "2026-10-20T17:00:00Z",
  startDate: null,
  targetDate: null,
  completedDate: null,
  health: null,
  latestUpdate: null,
  ...over,
});

const input = (over: Partial<BuildInput> = {}): BuildInput => ({
  projects: [project()],
  stages: STAGES,
  history: [
    { deal_id: 1, stage_id: "req", entered_at: "2026-10-20T17:00:00Z" },
    { deal_id: 1, stage_id: "build", entered_at: "2026-10-25T17:00:00Z" },
    { deal_id: 100, stage_id: "closedwon", entered_at: "2026-10-19T17:00:00Z" },
    { deal_id: 101, stage_id: "closedwon", entered_at: "2026-10-12T17:00:00Z" },
  ],
  summary: [{ deal_id: 1, last_touch_at: "2026-10-27T17:00:00Z", next_task_at: null }],
  links: [{ from_id: 1, to_type: "deal", to_id: 100 }],
  sales: [
    { id: 100, name: "Harbor Inn - Dana", stageId: "closedwon", ownerId: 3, amount: 500 },
    { id: 101, name: "Pine Lodge", stageId: "closedwon", ownerId: 3, amount: 300 },
  ],
  names: new Map([
    [3, "Raghu Ramdas"],
    [7, "Nihal Maharaj"],
  ]),
  now: NOW,
  ...over,
});

describe("buildDelivery", () => {
  it("builds a project from its onboarding deal and the sales deal it's linked to", () => {
    const { projects } = buildDelivery(input());
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({
      name: "Harbor Inn",
      stageLabel: "Agent build",
      deliveryOwner: "Nihal Maharaj",
      salesDeal: { id: 100, owner: "Raghu Ramdas", wonAt: "2026-10-19T17:00:00Z" },
      acv: 6000,
      daysInStage: 3,
      daysSinceWon: 9,
      daysSinceTouch: 1,
      warnings: [],
    });
  });

  it("lists won sales deals with no onboarding deal, longest waiting first", () => {
    const { waiting } = buildDelivery(input());
    expect(waiting.map((w) => [w.id, w.daysSinceWon, w.acv])).toEqual([[101, 16, 3600]]);
  });

  it("falls back to a won sales deal sharing the company", () => {
    const { projects, waiting } = buildDelivery(
      input({
        links: [
          { from_id: 1, to_type: "company", to_id: 50 },
          { from_id: 101, to_type: "company", to_id: 50 },
        ],
      }),
    );
    expect(projects[0].salesDeal?.id).toBe(101);
    expect(waiting.map((w) => w.id)).toEqual([100]);
  });

  it("flags what needs doing, worst first", () => {
    const { projects } = buildDelivery(
      input({
        projects: [project({ deliveryOwnerId: null, targetDate: "2026-10-27", health: "Off track" })],
        summary: [{ deal_id: 1, last_touch_at: "2026-10-15T17:00:00Z", next_task_at: null }],
        links: [],
      }),
    );
    expect(projects[0].warnings).toEqual(["past_target", "off_track", "no_delivery_owner", "quiet", "no_sales_deal"]);
    expect(projects[0].daysToTarget).toBe(-1);
  });

  it("counts a project never contacted as quiet", () => {
    const { projects } = buildDelivery(input({ summary: [] }));
    expect(projects[0].warnings).toEqual(["quiet"]);
  });

  it("doesn't flag finished projects", () => {
    const { projects } = buildDelivery(input({ projects: [project({ stageId: "cs", deliveryOwnerId: null, targetDate: "2026-10-01" })], summary: [] }));
    expect(projects[0]).toMatchObject({ done: true, warnings: [] });
  });

  it("skips deals in a stage the pipeline no longer has", () => {
    expect(buildDelivery(input({ projects: [project({ stageId: "gone" })] })).projects).toEqual([]);
  });

  it("puts projects with warnings first, then the longest in their stage", () => {
    const { projects } = buildDelivery(
      input({
        projects: [project({ id: 1, name: "A" }), project({ id: 2, name: "B", deliveryOwnerId: null }), project({ id: 3, name: "C" })],
        history: [
          { deal_id: 1, stage_id: "build", entered_at: "2026-10-25T17:00:00Z" },
          { deal_id: 3, stage_id: "build", entered_at: "2026-10-20T17:00:00Z" },
        ],
        summary: [1, 2, 3].map((id) => ({ deal_id: id, last_touch_at: "2026-10-27T17:00:00Z", next_task_at: null })),
        links: [],
        sales: [],
      }),
    );
    // Every one lacks a sales deal; B also lacks a delivery owner.
    expect(projects.map((p) => p.name)).toEqual(["B", "C", "A"]);
  });
});

describe("summarize", () => {
  it("counts open projects per stage and the average days from win to go-live", () => {
    const base = input();
    const { projects, waiting } = buildDelivery(
      input({
        projects: [project({ id: 1, stageId: "live" }), project({ id: 2, stageId: "req", deliveryOwnerId: null }), project({ id: 3, stageId: "cs" })],
        links: [{ from_id: 1, to_type: "deal", to_id: 100 }],
        history: [...base.history, { deal_id: 1, stage_id: "live", entered_at: "2026-10-26T17:00:00Z" }],
      }),
    );
    const s = summarize(projects, waiting, STAGES, [...base.history, { deal_id: 1, stage_id: "live", entered_at: "2026-10-26T17:00:00Z" }], "live");
    expect(s.byStage).toEqual([
      { id: "req", label: "Requirement collection", count: 1 },
      { id: "build", label: "Agent build", count: 0 },
      { id: "live", label: "Go-live", count: 1 },
    ]);
    // Project 1 is fine; project 2 has no delivery owner, sales deal or activity.
    expect(s).toMatchObject({ open: 2, needsAttention: 1, waiting: 1, avgDaysToGoLive: 7 });
  });
});
