import { describe, it, expect } from "vitest";
import { z } from "zod";
import { createSearchParams } from "@/lib/handler";

describe("createSearchParams (request-based)", () => {
  it("parses query params directly from a Request", () => {
    const getQuery = createSearchParams({ q: z.string().optional(), page: z.coerce.number().default(0) });
    const req = new Request("http://x/?q=hello&page=3");
    expect(getQuery(req)).toEqual({ q: "hello", page: 3 });
  });

  it("defaults fields missing from the request URL", () => {
    const getQuery = createSearchParams({ q: z.string().optional(), page: z.coerce.number().default(0) });
    const req = new Request("http://x/");
    expect(getQuery(req)).toEqual({ q: undefined, page: 0 });
  });
});
