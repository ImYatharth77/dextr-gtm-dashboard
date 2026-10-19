import { beforeEach, describe, expect, it, vi } from "vitest";

// The cache is read with the secret key, so base.ts must check the visitor's
// profile before handing out any cached rows.
const auth = vi.hoisted(() => ({ requireProfile: vi.fn() }));
const cached = vi.hoisted(() => ({ cachedRows: vi.fn(async () => [{ id: 1 }]) }));
vi.mock("@/lib/auth", () => auth);
vi.mock("./cached", () => ({ ...cached, SYNCED: "gtm-synced", SETTINGS: "gtm-settings" }));
// React's cache() only memoizes inside a request; in tests each call runs.
vi.mock("react", () => ({ cache: <T,>(f: T) => f }));

import { readDeals, readHubSpotOwners, readOverrides, readStageHistory, readTeam } from "./base";

const readers = { readDeals, readStageHistory, readOverrides, readTeam, readHubSpotOwners };

beforeEach(() => {
  auth.requireProfile.mockReset();
  cached.cachedRows.mockClear();
});

describe("cached readers check the visitor first", () => {
  for (const [name, read] of Object.entries(readers)) {
    it(`${name}: no profile, no data, and the cache isn't touched`, async () => {
      auth.requireProfile.mockRejectedValueOnce(new Error("NEXT_REDIRECT"));
      await expect(read()).rejects.toThrow("NEXT_REDIRECT");
      expect(cached.cachedRows).not.toHaveBeenCalled();
    });

    it(`${name}: a member gets the cached rows`, async () => {
      auth.requireProfile.mockResolvedValueOnce({ id: "u1", role: "member" });
      await expect(read()).resolves.toEqual([{ id: 1 }]);
      expect(cached.cachedRows).toHaveBeenCalledTimes(1);
    });
  }

  it("synced tables and dashboard-edited tables carry the right refresh tag", async () => {
    auth.requireProfile.mockResolvedValue({ id: "u1" });
    await readDeals();
    await readTeam();
    await readOverrides();
    const tags = cached.cachedRows.mock.calls.map((c) => [(c as unknown[])[1], (c as unknown[])[0]]);
    expect(tags).toEqual([
      ["hubspot_deals", "gtm-synced"],
      ["team_members", "gtm-settings"],
      ["deal_overrides", "gtm-settings"],
    ]);
  });
});
