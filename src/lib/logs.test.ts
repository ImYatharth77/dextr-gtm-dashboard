import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
const { describeError, scrub } = await import("./logs");

describe("logs", () => {
  // Who can view logs is decided by can_view_logs() in the database (tested with the SQL).

  it("never stores secrets, at any depth", () => {
    const out = scrub({ headers: { Authorization: "Bearer abc", cookie: "sb=1", accept: "json" }, apiToken: "x", nested: [{ password: "p" }] }) as Record<string, unknown>;
    expect(JSON.stringify(out)).not.toMatch(/abc|sb=1|"x"|"p"/);
    expect((out.headers as Record<string, unknown>).accept).toBe("json");
  });

  it("keeps an error's message, stack and digest", () => {
    const err = Object.assign(new Error("Couldn't read deals"), { digest: "123" });
    const d = describeError(err);
    expect(d.message).toBe("Couldn't read deals");
    expect(d.digest).toBe("123");
    expect(String(d.detail.stack)).toContain("Couldn't read deals");
    expect(describeError("plain").message).toBe("plain");
  });
});
