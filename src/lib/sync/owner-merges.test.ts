import { describe, expect, it } from "vitest";
import { mergeRows, readMerges, remapOwners } from "./owner-merges";

describe("remapOwners", () => {
  const merges = new Map([[168318346, 104692773]]);

  it("moves every owner column from the old owner to the new one", () => {
    const row = { id: 1, owner_id: 168318346, delivery_owner_id: 168318346, closed_by_id: 168318346, name: "Harbor Inn" };
    expect(remapOwners(row, merges)).toEqual({ id: 1, owner_id: 104692773, delivery_owner_id: 104692773, closed_by_id: 104692773, name: "Harbor Inn" });
    expect(row.owner_id).toBe(168318346); // the input is left alone
  });

  it("leaves other owners, empty owners and rows without owner columns as they are", () => {
    const row = { id: 2, owner_id: 167992833, closed_by_id: null };
    expect(remapOwners(row, merges)).toBe(row);
    expect(remapOwners({ id: 3, name: "x" }, merges)).toEqual({ id: 3, name: "x" });
    expect(remapOwners({ owner_id: 168318346 }, new Map())).toEqual({ owner_id: 168318346 });
  });
});

describe("readMerges", () => {
  it("follows a chain to its end, and drops a loop (bad data) rather than guess", () => {
    const m = readMerges([
      { from_owner_id: 1, to_owner_id: 2 },
      { from_owner_id: 2, to_owner_id: 3 },
      { from_owner_id: 7, to_owner_id: 8 },
      { from_owner_id: 8, to_owner_id: 7 },
    ]);
    expect(m.get(1)).toBe(3);
    expect(m.get(2)).toBe(3);
    expect(m.has(7)).toBe(false);
    expect(m.has(8)).toBe(false);
  });
});

describe("mergeRows", () => {
  it("reads the setting and skips anything malformed", () => {
    expect(mergeRows({ merges: [{ from_owner_id: 168318346, to_owner_id: 104692773, note: "Alex" }, { from_owner_id: "x" }, null, { from_owner_id: 5, to_owner_id: -1 }] })).toEqual([{ from_owner_id: 168318346, to_owner_id: 104692773 }]);
    expect(mergeRows(null)).toEqual([]);
    expect(mergeRows({ merges: "nope" })).toEqual([]);
  });
});
