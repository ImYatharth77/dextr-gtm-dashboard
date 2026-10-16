import { describe, expect, it } from "vitest";
import { generatePassword, newPasswordProblem } from "./password";

describe("newPasswordProblem", () => {
  it("accepts a good new password", () => {
    expect(newPasswordProblem("correct-horse-battery", "correct-horse-battery", "old-password-1")).toBeNull();
  });
  it("explains what's wrong", () => {
    expect(newPasswordProblem("short", "short")).toBe("Use at least 10 characters.");
    expect(newPasswordProblem("long-enough-1", "long-enough-2")).toBe("The two new passwords don't match.");
    expect(newPasswordProblem("same-as-before", "same-as-before", "same-as-before")).toBe("Pick a password different from your current one.");
    expect(newPasswordProblem("x".repeat(73), "x".repeat(73))).toBe("Use 72 characters or fewer.");
  });
});

describe("generatePassword", () => {
  it("makes 4 groups of 4 readable characters that pass the rules", () => {
    const p = generatePassword();
    expect(p).toMatch(/^[A-HJ-NP-Za-km-np-z2-9]{4}(-[A-HJ-NP-Za-km-np-z2-9]{4}){3}$/);
    expect(newPasswordProblem(p, p)).toBeNull();
  });
  it("is different every time", () => {
    const seen = new Set(Array.from({ length: 200 }, () => generatePassword()));
    expect(seen.size).toBe(200);
  });
});
