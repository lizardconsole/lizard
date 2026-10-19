import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256 } from "@/lib/hash";

function reference(data: string): string {
  return createHash("sha256").update(data).digest("hex");
}

describe("sha256", () => {
  it("hashes a single value exactly as before", () => {
    expect(sha256("abc")).toBe(reference("abc"));
  });

  it("joins several parts with NUL", () => {
    expect(sha256("a", "b", "c")).toBe(reference("a\0b\0c"));
  });

  it("keeps parts distinct, so moving a boundary changes the hash", () => {
    expect(sha256("ab", "c")).not.toBe(sha256("a", "bc"));
  });

  it("accepts bytes alongside strings", () => {
    expect(sha256(new TextEncoder().encode("a"), "b")).toBe(reference("a\0b"));
  });
});
