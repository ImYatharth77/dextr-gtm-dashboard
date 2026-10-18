import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
const { canViewLogs, describeError, scrub } = await import("./logs");

describe("logs", () => {
  it("only Yatharth can view logs, whatever the email's case", () => {
    expect(canViewLogs("Yatharth@Dextr.ai")).toBe(true);
    expect(canViewLogs("raghu.r@dextr.ai")).toBe(false);
    expect(canViewLogs(null)).toBe(false);
  });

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
