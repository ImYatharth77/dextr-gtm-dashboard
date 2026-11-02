import { describe, expect, it } from "vitest";
import { activeTasks, addMonthsKey, checklistFor, quarterFor } from "./checklist";

describe("addMonthsKey", () => {
  it("keeps the day, or uses the month's last day", () => {
    expect(addMonthsKey("2026-11-02", 3)).toBe("2027-02-02");
    expect(addMonthsKey("2026-11-30", 3)).toBe("2027-02-28");
    expect(addMonthsKey("2027-11-30", 3)).toBe("2028-02-29");
    expect(addMonthsKey("2026-10-31", 12)).toBe("2027-10-31");
  });
});

describe("quarterFor", () => {
  it("starts on the day the deal was created", () => {
    expect(quarterFor("2026-11-02", "2026-11-02")).toEqual({ start: "2026-11-02", end: "2027-02-01", number: 1, daysLeft: 92 });
  });
  it("moves to the next quarter on the anniversary day", () => {
    expect(quarterFor("2026-11-02", "2027-02-01")).toMatchObject({ start: "2026-11-02", number: 1, daysLeft: 1 });
    expect(quarterFor("2026-11-02", "2027-02-02")).toMatchObject({ start: "2027-02-02", end: "2027-05-01", number: 2 });
    expect(quarterFor("2026-11-02", "2028-11-15")).toMatchObject({ start: "2028-11-02", number: 9 });
  });
  it("counts from the creation date, so the 31st comes back after a short month", () => {
    expect(quarterFor("2026-08-31", "2026-12-15")).toMatchObject({ start: "2026-11-30", end: "2027-02-27" });
    expect(quarterFor("2026-08-31", "2027-03-05")).toMatchObject({ start: "2027-02-28", end: "2027-05-30" });
    expect(quarterFor("2026-08-31", "2027-06-01")).toMatchObject({ start: "2027-05-31" });
  });
  it("treats a date before creation as the first quarter", () => {
    expect(quarterFor("2026-11-02", "2026-10-01")).toMatchObject({ start: "2026-11-02", number: 1, daysLeft: 92 });
  });
});

describe("checklistFor", () => {
  const tasks = activeTasks([
    { id: 3, label: "QBR call", position: 1, archived_at: null },
    { id: 1, label: "Health check", position: 0, archived_at: null },
    { id: 2, label: "Old task", position: 2, archived_at: "2026-10-01T00:00:00Z" },
  ]);
  it("lists the tasks in order without removed ones", () => {
    expect(tasks).toEqual([
      { id: 1, label: "Health check" },
      { id: 3, label: "QBR call" },
    ]);
  });
  it("counts only this quarter's ticks for tasks still in use", () => {
    const done = [
      { deal_id: 9, task_id: 1, quarter_start: "2026-11-02", done_by_name: "Sydnie", done_at: "2026-11-05T17:00:00Z" },
      { deal_id: 9, task_id: 3, quarter_start: "2026-08-02", done_by_name: "Sydnie", done_at: "2026-08-05T17:00:00Z" },
      { deal_id: 9, task_id: 2, quarter_start: "2026-11-02", done_by_name: "Sydnie", done_at: "2026-11-05T17:00:00Z" },
    ];
    const c = checklistFor("2026-08-02", "2026-11-20", tasks, done);
    expect(c.quarter.start).toBe("2026-11-02");
    expect(c.done).toBe(1);
    expect(c.total).toBe(2);
    expect(c.items[0]).toEqual({ taskId: 1, label: "Health check", done: true, doneBy: "Sydnie", doneAt: "2026-11-05T17:00:00Z" });
    expect(c.items[1].done).toBe(false);
  });
});
