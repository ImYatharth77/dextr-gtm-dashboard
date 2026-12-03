import { describe, expect, it } from "vitest";
import { DEFAULT_SEGMENT, readSegment, SEGMENTS, segmentOf, splitBySegment } from "./segments";

describe("segments", () => {
  it("defaults to SMB", () => {
    expect(DEFAULT_SEGMENT).toBe("smb");
    expect(readSegment(null)).toBe("smb");
    expect(readSegment("nonsense")).toBe("smb");
    expect(readSegment("enterprise")).toBe("enterprise");
  });

  it("reads HubSpot's values and never guesses an empty or unknown one", () => {
    expect(segmentOf("SMB")).toBe("smb");
    expect(segmentOf(" Enterprise ")).toBe("enterprise");
    expect(segmentOf(null)).toBeNull();
    expect(segmentOf("")).toBeNull();
    expect(segmentOf("Mid-market")).toBeNull();
  });

  it("splits deals so the two segments and no segment add up to all of them", () => {
    const deals = [{ deal_segment: "SMB" }, { deal_segment: "Enterprise" }, { deal_segment: null }, { deal_segment: "SMB" }, { deal_segment: "" }];
    const smb = splitBySegment(deals, "smb");
    const ent = splitBySegment(deals, "enterprise");
    expect(smb.inSegment).toHaveLength(2);
    expect(ent.inSegment).toHaveLength(1);
    expect(smb.noSegment).toBe(2);
    expect(ent.noSegment).toBe(2);
    expect(smb.inSegment.length + ent.inSegment.length + smb.noSegment).toBe(deals.length);
  });

  it("has an empty rules spot for each segment", () => {
    for (const s of SEGMENTS) expect(s.rules).toEqual({});
  });
});
