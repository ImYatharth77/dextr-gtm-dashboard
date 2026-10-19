import { describe, expect, it, vi } from "vitest";
import { AIRCALL_OVERLAP_SEC, HUBSPOT_OVERLAP_MS, aircallPageResumeSec, aircallStartSec, hubspotFinishedCursor, hubspotPageCursor } from "./cursor";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

const run = Date.parse("2026-10-19T12:00:00Z");

describe("HubSpot resume point", () => {
  it("a backlog moves forward to the page's latest change", () => {
    expect(hubspotPageCursor(["2026-10-01T00:00:00Z", "2026-10-02T00:00:00Z"], run)?.toISOString()).toBe("2026-10-02T00:00:00.000Z");
  });
  it("recent changes keep the 10-minute overlap: never later than just before the run began", () => {
    expect(hubspotPageCursor(["2026-10-19T11:59:00Z"], run)?.getTime()).toBe(run - HUBSPOT_OVERLAP_MS);
  });
  it("a page without usable times doesn't move the cursor", () => {
    expect(hubspotPageCursor([undefined, "", "not a date"], run)).toBeNull();
  });
  it("a finished run resumes just before it began", () => {
    expect(hubspotFinishedCursor(run).getTime()).toBe(run - HUBSPOT_OVERLAP_MS);
  });
});

describe("Aircall resume point", () => {
  it("the first run starts six months back", () => {
    expect(aircallStartSec(null, run)).toBe(run / 1000 - 183 * 86400);
    expect(aircallStartSec(new Date("2026-10-18T00:00:00Z"), run)).toBe(Date.parse("2026-10-18T00:00:00Z") / 1000);
  });
  it("moves to the latest call seen while catching up", () => {
    const since = Date.parse("2026-09-01T00:00:00Z") / 1000;
    const last = Date.parse("2026-09-10T00:00:00Z") / 1000;
    expect(aircallPageResumeSec([since + 60, last], run, since)).toBe(last);
  });
  it("once caught up, keeps re-reading the last day of calls", () => {
    const since = run / 1000 - 2 * 86400;
    expect(aircallPageResumeSec([run / 1000 - 60], run, since)).toBe(run / 1000 - AIRCALL_OVERLAP_SEC);
  });
  it("never moves backwards", () => {
    const since = run / 1000 - 3600;
    expect(aircallPageResumeSec([run / 1000 - 60], run, since)).toBeNull();
  });
});

describe("clean-up of deleted records", () => {
  it("stops at the deadline without asking HubSpot anything, and reports the run as unfinished", async () => {
    const { markArchived } = await import("./hubspot-sync");
    const hs = { listArchivedIds: vi.fn(), listAllIds: vi.fn() };
    const result = await markArchived(hs as never, {} as never, Date.now() - 1);
    expect(result).toEqual({ count: 0, finished: false });
    expect(hs.listArchivedIds).not.toHaveBeenCalled();
  });
});
