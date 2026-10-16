import { describe, expect, it } from "vitest";
import { allowedWhileMustChangePassword, isLoggedOutOnlyPath, isPublicPath, isSelfAuthPath } from "./routes";
import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it("keeps paths on this site", () => {
    expect(safeNext("/pipeline")).toBe("/pipeline");
    expect(safeNext("/accounts?id=12")).toBe("/accounts?id=12");
  });

  it("rejects anything that could leave the site", () => {
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "evil", "", "/\nfoo"]) {
      expect(safeNext(bad)).toBe("/");
    }
    expect(safeNext(null)).toBe("/");
    expect(safeNext(undefined, "/set-password")).toBe("/set-password");
  });
});

describe("route lists", () => {
  it("only the login page is public", () => {
    expect(isPublicPath("/login")).toBe(true);
    expect(isPublicPath("/forgot-password")).toBe(false);
    expect(isPublicPath("/auth/confirm")).toBe(false);
    expect(isPublicPath("/change-password")).toBe(false);
    expect(isPublicPath("/")).toBe(false);
    expect(isPublicPath("/settings")).toBe(false);
    expect(isPublicPath("/set-password")).toBe(false);
    expect(isPublicPath("/loginx")).toBe(false);
  });

  it("logged-in users are bounced off the login page", () => {
    expect(isLoggedOutOnlyPath("/login")).toBe(true);
    expect(isLoggedOutOnlyPath("/change-password")).toBe(false);
  });

  it("someone who must change their password can only reach that page (and APIs)", () => {
    expect(allowedWhileMustChangePassword("/change-password")).toBe(true);
    expect(allowedWhileMustChangePassword("/api/sync/hubspot")).toBe(true);
    expect(allowedWhileMustChangePassword("/")).toBe(false);
    expect(allowedWhileMustChangePassword("/settings")).toBe(false);
    expect(allowedWhileMustChangePassword("/change-passwordx")).toBe(false);
  });
});

describe("API routes", () => {
  it("handle their own auth instead of redirecting to login", () => {
    expect(isSelfAuthPath("/api/sync/hubspot")).toBe(true);
    expect(isSelfAuthPath("/api")).toBe(true);
    expect(isSelfAuthPath("/apis")).toBe(false);
    expect(isSelfAuthPath("/settings")).toBe(false);
  });
});
