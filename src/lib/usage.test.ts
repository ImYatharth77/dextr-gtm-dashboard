import { describe, expect, it } from "vitest";
import { summarizeUsage, type Usage } from "./usage";

const MB = 1024 * 1024;
const base: Usage = {
  db_bytes: 120 * MB,
  limit_bytes: 500 * MB,
  tables: [],
  snapshots: [{ day: "2026-10-18", db_bytes: 120 * MB }],
  activities: { total: 16_000, last_30_days: 8_000, bytes: 60 * MB },
  associations_bytes: 10 * MB,
  calls: { total: 5_000, last_30_days: 2_500, bytes: 4 * MB },
};

describe("summarizeUsage", () => {
  it("estimates growth from the last 30 days until there are 14 days of snapshots", () => {
    const s = summarizeUsage(base);
    expect(s.growthMeasured).toBe(false);
    expect(s.growthPerMonth / MB).toBeCloseTo(0.5 * 70 + 0.5 * 4); // 37 MB a month
    expect(s.monthsLeft).toBeCloseTo(380 / 37, 1);
    expect(s.level).toBe("ok");
    expect(s.warnings).toEqual([]);
  });

  it("measures growth from daily snapshots once they span 14 days", () => {
    const s = summarizeUsage({ ...base, snapshots: [{ day: "2026-10-01", db_bytes: 100 * MB }, { day: "2026-10-31", db_bytes: 130 * MB }] });
    expect(s.growthMeasured).toBe(true);
    expect(s.growthPerMonth / MB).toBeCloseTo(30);
  });

  it("warns at 70%, alarms at 90%, and says when it's read-only", () => {
    expect(summarizeUsage({ ...base, db_bytes: 360 * MB }).level).toBe("warn");
    expect(summarizeUsage({ ...base, db_bytes: 360 * MB }).warnings[0]).toMatch(/72% full\. Plan the Supabase Pro upgrade/);
    expect(summarizeUsage({ ...base, db_bytes: 460 * MB }).warnings[0]).toMatch(/92% full\. Upgrade to Supabase Pro now/);
    expect(summarizeUsage({ ...base, db_bytes: 510 * MB }).warnings[0]).toMatch(/read-only/);
  });

  it("warns when it fills up within 3 months, even below 70%", () => {
    const s = summarizeUsage({ ...base, db_bytes: 300 * MB, activities: { ...base.activities, last_30_days: 16_000 } });
    expect(s.level).toBe("ok");
    expect(s.warnings.join(" ")).toMatch(/fills up in about 3 months|fills up in about 2 months/);
  });
});
