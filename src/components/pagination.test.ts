import { describe, expect, it } from "vitest";
import { pageList } from "./pagination";

describe("pageList", () => {
  it("shows every page when there are few", () => {
    expect(pageList(1, 3)).toEqual([1, 2, 3]);
  });
  it("keeps first, last and the pages around the current one", () => {
    expect(pageList(5, 9)).toEqual([1, "gap", 4, 5, 6, "gap", 9]);
    expect(pageList(1, 9)).toEqual([1, 2, "gap", 9]);
    expect(pageList(9, 9)).toEqual([1, "gap", 8, 9]);
  });
});
