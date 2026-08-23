import { describe, it, expect } from "vitest";
import { assertSafeFragment } from "@/lib/guard/expr-guard";
import { GuardError } from "@/lib/guard/guard";

describe("assertSafeFragment", () => {
  it("passes through a plain expression unchanged", () => {
    const sql = "CONCAT_WS(' ', first_name, last_name)";
    expect(assertSafeFragment(sql)).toBe(sql);
  });

  it("rejects a semicolon", () => {
    expect(() => assertSafeFragment("1); DROP TABLE x;--")).toThrow(GuardError);
  });

  it("rejects a -- comment", () => {
    expect(() => assertSafeFragment("first_name -- comment")).toThrow(GuardError);
  });

  it("rejects a /* */ comment", () => {
    expect(() => assertSafeFragment("first_name /* comment */")).toThrow(GuardError);
  });

  it("rejects a # comment (MySQL)", () => {
    expect(() => assertSafeFragment("first_name # comment")).toThrow(GuardError);
  });
});
