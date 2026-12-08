import { describe, expect, it } from "vitest";
import { excludedOwners, splitExcluded } from "./email-exclusions";

describe("excludedOwners", () => {
  it("reads the setting and skips anything malformed", () => {
    expect([...excludedOwners({ owner_ids: [166889552, "x", -3, "104692773"] })]).toEqual([166889552, 104692773]);
    expect(excludedOwners(null).size).toBe(0);
    expect(excludedOwners({ owner_ids: "166889552" }).size).toBe(0);
  });
});

describe("splitExcluded", () => {
  it("drops excluded owners' emails and keeps the rest, including emails with no owner", () => {
    const rows = [
      { id: 1, owner_id: 166889552 },
      { id: 2, owner_id: 167992833 },
      { id: 3, owner_id: null },
      { id: 4, owner_id: 166889552 },
    ];
    const { keep, drop } = splitExcluded(rows, new Set([166889552]));
    expect(keep.map((r) => r.id)).toEqual([2, 3]);
    expect(drop).toEqual([1, 4]);
  });

  it("keeps everything when nobody is excluded", () => {
    const rows = [{ id: 1, owner_id: 5 }];
    expect(splitExcluded(rows, new Set())).toEqual({ keep: rows, drop: [] });
  });
});
