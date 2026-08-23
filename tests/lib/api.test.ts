import { describe, it, expect } from "vitest";
import { z } from "zod";
import { createSearchParams } from "@/lib/api";

describe("createSearchParams", () => {
  it("reads a plain scalar field, defaulting a missing one", () => {
    const getQuery = createSearchParams({
      q: z.string().optional(),
      page: z.coerce.number().int().min(0).default(0),
    });
    expect(getQuery(new URL("http://x/?q=hello&page=2"))).toEqual({ q: "hello", page: 2 });
    expect(getQuery(new URL("http://x/"))).toEqual({ q: undefined, page: 0 });
  });

  it("uses getAll for an array field, even when optional/defaulted", () => {
    const getQuery = createSearchParams({
      tags: z.array(z.string()).optional(),
      names: z.array(z.string()).default(["fallback"]),
    });
    expect(getQuery(new URL("http://x/?tags=a&tags=b&names=x&names=y"))).toEqual({
      tags: ["a", "b"],
      names: ["x", "y"],
    });
  });

  it("treats a missing array param as absent, not an empty array, so .default() applies", () => {
    const getQuery = createSearchParams({ tags: z.array(z.string()).default(["fallback"]) });
    expect(getQuery(new URL("http://x/"))).toEqual({ tags: ["fallback"] });
  });

  it("does not treat a single repeated value as a scalar", () => {
    const getQuery = createSearchParams({ tags: z.array(z.string()).optional() });
    expect(getQuery(new URL("http://x/?tags=only-one"))).toEqual({ tags: ["only-one"] });
  });
});
