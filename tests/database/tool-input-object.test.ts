import { describe, it, expect } from "vitest";
import { z } from "zod";

const { toolInputObject, toolInput } = await import("@/app/api/ai/agent");

const PLAN = { name: "Customer 360", wantsDateRange: true, panels: [{ title: "Revenue" }] };

describe("tool payload normalisation", () => {
  it("passes a real object straight through", () => {
    expect(toolInputObject(PLAN, "dashboard plan")).toEqual(PLAN);
  });

  it("parses a payload the provider returned as JSON text", () => {
    expect(toolInputObject(JSON.stringify(PLAN), "dashboard plan")).toEqual(PLAN);
  });

  it("parses a double-encoded payload", () => {
    expect(toolInputObject(JSON.stringify(JSON.stringify(PLAN)), "dashboard plan")).toEqual(PLAN);
  });

  it("returns something the forced-connection pass can safely mutate", () => {
    const parsed = toolInputObject(JSON.stringify(PLAN), "dashboard plan");
    expect(() => {
      parsed.wantsDateRange = false;
    }).not.toThrow();
    expect(parsed.wantsDateRange).toBe(false);
    expect(Array.isArray(parsed.panels)).toBe(true);
  });

  it("rejects shapes that are not a plan object", () => {
    for (const bad of [null, undefined, 42, "not json", '"just a string"', "[1,2,3]", JSON.stringify([PLAN])]) {
      expect(() => toolInputObject(bad, "dashboard plan"), String(bad)).toThrow(/unreadable dashboard plan/);
    }
  });
});

const fixesSchema = z.object({ fixes: z.array(z.object({ id: z.string(), sql: z.string() })) });
const FIXES = { fixes: [{ id: "p1", sql: "SELECT 1" }] };

describe("validation-agent fixes survive a stringified payload", () => {
  it("keeps repairs the bare schema would have silently dropped", () => {
    expect(fixesSchema.safeParse(JSON.stringify(FIXES)).success).toBe(false);
    const parsed = toolInput(fixesSchema).safeParse(JSON.stringify(FIXES));
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.fixes).toEqual(FIXES.fixes);
  });

  it("still rejects a genuinely malformed fixes payload", () => {
    expect(toolInput(fixesSchema).safeParse('{"fixes":"nope"}').success).toBe(false);
    expect(toolInput(fixesSchema).safeParse("sorry, I could not").success).toBe(false);
  });
});
