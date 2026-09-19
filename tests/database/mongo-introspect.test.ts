import { describe, it, expect } from "vitest";
import { inferColumns } from "@/app/api/database/mongo/introspect";

describe("inferColumns", () => {
  it("captures every root-level key regardless of nested dynamic maps", () => {
    const docs = Array.from({ length: 30 }, (_, i) => ({
      _id: `id-${i}`,
      name: `user-${i}`,
      metadata: { [`dyn_key_${i}`]: i },
    }));

    const columns = inferColumns(docs);
    const names = columns.map((c) => c.name);

    expect(names).toContain("_id");
    expect(names).toContain("name");
    expect(names).toContain("metadata");
    expect(columns.find((c) => c.name === "metadata")?.udtName).toBe("jsonb");
  });

  it("bounds distinct nested keys instead of exploding for a dynamic-keyed sub-object", () => {
    const docs = Array.from({ length: 200 }, (_, i) => ({
      _id: `id-${i}`,
      metadata: { [`dyn_key_${i}`]: i },
    }));

    const columns = inferColumns(docs);

    expect(columns.map((c) => c.name)).toEqual(["_id", "metadata"]);
  });

  it("still captures a normal fixed-shape root field alongside a dynamic one", () => {
    const docs = Array.from({ length: 10 }, (_, i) => ({
      _id: `id-${i}`,
      status: i % 2 === 0 ? "active" : "inactive",
      tags: { [`tag_${i}`]: true },
    }));

    const columns = inferColumns(docs);
    const names = columns.map((c) => c.name);

    expect(names).toEqual(["_id", "status", "tags"]);
    expect(columns.find((c) => c.name === "status")?.udtName).toBe("text");
  });
});
