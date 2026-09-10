import { describe, it, expect } from "vitest";
import { z } from "zod";
import { createSearchParams, safeParseObject } from "@/lib/zod";

describe("createSearchParams", () => {
  it("reads a plain scalar field, defaulting a missing one", () => {
    const getQuery = createSearchParams({
      q: z.string().optional(),
      page: z.coerce.number().int().min(0).default(0),
    });
    expect(getQuery(new URL("http://x/?q=hello&page=2").searchParams)).toEqual({ q: "hello", page: 2 });
    expect(getQuery(new URL("http://x/").searchParams)).toEqual({ q: undefined, page: 0 });
  });

  it("uses getAll for an array field, even when optional/defaulted", () => {
    const getQuery = createSearchParams({
      tags: z.array(z.string()).optional(),
      names: z.array(z.string()).default(["fallback"]),
    });
    expect(getQuery(new URL("http://x/?tags=a&tags=b&names=x&names=y").searchParams)).toEqual({
      tags: ["a", "b"],
      names: ["x", "y"],
    });
  });

  it("treats a missing array param as absent, not an empty array, so .default() applies", () => {
    const getQuery = createSearchParams({ tags: z.array(z.string()).default(["fallback"]) });
    expect(getQuery(new URL("http://x/").searchParams)).toEqual({ tags: ["fallback"] });
  });

  it("does not treat a single repeated value as a scalar", () => {
    const getQuery = createSearchParams({ tags: z.array(z.string()).optional() });
    expect(getQuery(new URL("http://x/?tags=only-one").searchParams)).toEqual({ tags: ["only-one"] });
  });
});

describe("safeParseObject", () => {
  const shape = { edit: z.coerce.boolean(), panel: z.uuid().optional() };
  const schema = z.object(shape);
  const fallback = { edit: false, panel: undefined };

  it("parses successfully when every field is valid", () => {
    const result = safeParseObject(schema, { edit: "true", panel: undefined }, fallback);
    expect(result).toEqual({ values: { edit: true, panel: undefined }, error: null });
  });

  it("resets only the field that failed, keeping valid fields as parsed", () => {
    const result = safeParseObject(schema, { edit: "true", panel: "not-a-uuid" }, fallback);
    expect(result.values).toEqual({ edit: true, panel: undefined });
    expect(result.error).toContain("panel");
  });

  it("falls back to the given default when even the repaired object can't parse", () => {
    const strictShape = { pair: z.string().refine((v): boolean => v === "ab", "must be ab") };
    const strictSchema = z.object(strictShape);
    const result = safeParseObject(strictSchema, { pair: "zz" }, { pair: "fallback" });
    expect(result.values).toEqual({ pair: "fallback" });
    expect(result.error).toContain("pair");
  });
});
