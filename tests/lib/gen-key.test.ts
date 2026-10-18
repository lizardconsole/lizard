import { describe, it, expect } from "vitest";
import { genKey } from "@/lib/gen-key";

describe("genKey", () => {
  it("joins parts with dots and keeps their case", () => {
    expect(genKey("ai", "doctor", "Progress")).toBe("ai.doctor.Progress");
    expect(genKey("rows", "Orders")).not.toBe(genKey("rows", "orders"));
  });

  it("joins an array part with commas, sorted, so the order it was picked in doesn't matter", () => {
    expect(genKey("ai", "settings", ["conn-b", "conn-a"], ["Public"])).toBe("ai.settings.conn-a,conn-b.Public");
    expect(genKey("ai", "settings", ["conn-a", "Conn-B"])).toBe(genKey("ai", "settings", ["Conn-B", "conn-a"]));
  });

  it("skips falsy parts and empty arrays, and flattens nested arrays", () => {
    const name = "";
    const schema = "Public";
    expect(genKey("ai", name && `name:${name}`, schema && `schema:${schema}`, undefined, null, false, [], ["b", ["A", null]])).toBe(
      "ai.schema:Public.A,b",
    );
  });
});
