import { describe, it, expect } from "vitest";
import { DYNAMIC_KEY, detectDynamicKeys, inferColumns } from "@/app/api/database/mongo/introspect";
import { collectionFieldColumns } from "@/app/api/database/mongo/field-tree";
import { connectionToDBML } from "@/lib/introspect/dbml";
import type { ConnectionCatalog, SchemaTable } from "@/lib/types";

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

function day(i: number): string {
  return `2026-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`;
}

function word(i: number): string {
  return `opt${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`;
}

describe("detectDynamicKeys", () => {
  it("ignores a fixed-shape sub-object", () => {
    const objects = range(100).map((i) => ({ street: `s${i}`, city: "Pune", zip: "411001" }));
    expect(detectDynamicKeys(objects)).toBeUndefined();
  });

  it("detects one different key per document", () => {
    const found = detectDynamicKeys(range(100).map((i) => ({ [`u_${8000 + i}`]: i })));
    expect(found?.distinct).toBe(100);
    expect(found?.examples).toEqual(["u_8000", "u_8001", "u_8002"]);
  });

  it("detects partly overlapping date keys", () => {
    const objects = range(100).map((i) => Object.fromEntries(range(5).map((j) => [day(i * 5 + j), j])));
    expect(detectDynamicKeys(objects)).toBeDefined();
  });

  it("ignores many optional settings with plain names", () => {
    const objects = range(100).map((i) => Object.fromEntries(range(3).map((j) => [word((i + j * 11) % 30), true])));
    expect(detectDynamicKeys(objects)).toBeUndefined();
  });

  it("ignores a single rare optional key", () => {
    const objects = range(20).map((i) => ({ _id: i, name: "n", ...(i === 0 && { legacy: true }) }));
    expect(detectDynamicKeys(objects)).toBeUndefined();
  });

  it("detects one document holding hundreds of id keys", () => {
    expect(detectDynamicKeys([Object.fromEntries(range(500).map((i) => [`u${100 + i}`, i]))])).toBeDefined();
  });
});

describe("collectionFieldColumns", () => {
  it("collapses a map whose values are objects into one <key> subtree", () => {
    const docs = range(100).map((i) => ({ _id: i, stats: { [`u_${1000 + i}`]: { count: i, last: new Date(0) } } }));
    const columns = collectionFieldColumns(docs, 3);
    const names = columns.map((c) => c.name);

    expect(names).toEqual(["_id", "stats", `stats.${DYNAMIC_KEY}`, `stats.${DYNAMIC_KEY}.count`, `stats.${DYNAMIC_KEY}.last`]);
    expect(columns.find((c) => c.name === "stats")?.udtName).toBe("map<string, object>");
    expect(columns.find((c) => c.name === `stats.${DYNAMIC_KEY}`)?.comment).toMatch(/^dynamic keys \(100 distinct in 100 sampled\)/);
  });

  it("collapses a map inside array items", () => {
    const docs = range(100).map((i) => ({ _id: i, items: [{ sku: "a", attrs: { [`k_${100 + i}`]: "x" } }] }));
    const names = collectionFieldColumns(docs, 3).map((c) => c.name);

    expect(names).toContain(`items[].attrs.${DYNAMIC_KEY}`);
    expect(names.filter((n) => n.startsWith("items[].attrs.k_"))).toEqual([]);
  });

  it("keeps fixed fields next to dynamic top-level keys", () => {
    const docs = range(100).map((i) => ({ _id: i, region: "west", [day(i)]: i }));
    const columns = collectionFieldColumns(docs, 2);

    expect(columns.map((c) => c.name)).toEqual(["_id", "region", DYNAMIC_KEY]);
    expect(columns.find((c) => c.name === DYNAMIC_KEY)?.udtName).toBe("int");
  });

  it("produces DBML for a collapsed map", () => {
    const docs = range(100).map((i) => ({ _id: i, metadata: { [`u_${8000 + i}`]: i } }));
    const table = { schema: null, name: "orders", columns: collectionFieldColumns(docs, 2) } as SchemaTable;
    const conn = { connectionName: "events", engine: "mongo", database: "events" } as ConnectionCatalog;
    const dbml = connectionToDBML(conn, {
      tables: [
        {
          ...table,
          kind: "table",
          comment: null,
          rowEstimate: 100,
          primaryKey: ["_id"],
          foreignKeys: [],
          uniqueConstraints: [],
          checkConstraints: [],
          indexes: [],
          indexedColumns: [],
        } as SchemaTable,
      ],
    });

    expect(dbml).toContain('"metadata" "map<string, int>"');
    expect(dbml).toContain('"metadata.<key>" int');
  });
});

describe("inferColumns", () => {
  it("drops dynamic top-level keys from the catalog columns", () => {
    const docs = range(100).map((i) => ({ _id: i, region: "west", [day(i)]: i }));
    expect(inferColumns(docs).map((c) => c.name)).toEqual(["_id", "region"]);
  });

  it("keeps polymorphic top-level fields with plain names", () => {
    const docs = range(100).map((i) => ({
      _id: i,
      type: `t${i % 30}`,
      ts: i,
      ...Object.fromEntries(range(3).map((j) => [word((i % 30) * 3 + j), j])),
    }));
    expect(inferColumns(docs)).toHaveLength(93);
  });

  it("keeps named fields next to many id keys in a tiny sample", () => {
    const docs = [
      { _id: 1, name: "a", email: "e", ...Object.fromEntries(range(60).map((d) => [day(d), d])) },
      { _id: 2, name: "b" },
    ];
    expect(inferColumns(docs).map((c) => c.name)).toEqual(["_id", "name", "email"]);
  });
});

describe("detectDynamicKeys with named fields", () => {
  it("keeps sparse named fields next to dynamic date keys", () => {
    const docs = range(100).map((i) => ({ _id: i, region: "west", [day(i)]: i, ...(i % 20 === 0 && { deletedAt: i }) }));
    expect(inferColumns(docs).map((c) => c.name)).toEqual(["_id", "region", "deletedAt"]);
  });

  it("does not treat a popular date key as a fixed column", () => {
    const docs = range(100).map((i) => ({ _id: i, ...(i % 10 < 7 && { "2026-11-20": 1 }), [day(i)]: i, [day(i + 50)]: i }));
    const found = detectDynamicKeys(docs);

    expect(found?.fixed.has("2026-11-20")).toBe(false);
    expect(inferColumns(docs).map((c) => c.name)).toEqual(["_id"]);
  });
});

describe("collectionFieldColumns arrays of maps", () => {
  it("labels a field that is a map in some docs and an array of maps in others", () => {
    const docs = range(100).map((i) => ({
      _id: i,
      buckets: i % 2 ? { [day(i)]: i, [day(i + 40)]: i } : [{ [day(i)]: i, [day(i + 40)]: i }],
    }));
    expect(collectionFieldColumns(docs, 3).find((c) => c.name === "buckets")?.udtName).toBe("map<string, int>|array<map<string, int>>");
  });

  it("labels an array of maps with its element map type", () => {
    const docs = range(100).map((i) => ({ _id: i, buckets: [{ [day(i)]: i, [day(i + 40)]: i }] }));
    const columns = collectionFieldColumns(docs, 3);

    expect(columns.find((c) => c.name === "buckets")?.udtName).toBe("array<map<string, int>>");
    expect(columns.map((c) => c.name)).toContain(`buckets[].${DYNAMIC_KEY}`);
  });
});
