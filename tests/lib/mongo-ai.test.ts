import { describe, it, expect } from "vitest";
import { ObjectId } from "mongodb";
import type { Catalog, ConnectionCatalog, DBEngine, SchemaTable } from "@/lib/types";
import { collectionFieldColumns, collectionFieldTable } from "@/app/api/database/mongo/field-tree";
import { resolveForcedConnection } from "@/app/api/ai/agent";
import { isMongoScope } from "@/app/api/ai/mongo";
import { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { systemPrompt } from "@/app/api/ai/prompts";
import { connectionToDBML } from "@/lib/introspect/dbml";
import type { Skeleton } from "@/app/api/ai/skeleton";

const docs = [
  {
    _id: new ObjectId(),
    status: "paid",
    customer: { name: "Ada", address: { city: "Pune", geo: { lat: 1 } } },
    items: [
      { sku: "A1", qty: 2 },
      { sku: "B2", qty: 1 },
    ],
  },
  { _id: new ObjectId(), status: null, customer: { name: "Bo" }, items: [] },
];

function names(depth: number): string[] {
  return collectionFieldColumns(docs, depth).map((c) => c.name);
}

function collection(name: string): SchemaTable {
  return {
    schema: null,
    name,
    kind: "table",
    comment: null,
    rowEstimate: 2,
    columns: [],
    primaryKey: ["_id"],
    foreignKeys: [],
    uniqueConstraints: [],
    checkConstraints: [],
    indexedColumns: [],
    indexes: [],
  };
}

function conn(name: string, engine: DBEngine): ConnectionCatalog {
  return {
    connectionId: `${name}-id`,
    connectionName: name,
    engine,
    database: "shop",
    schemas: [{ name: "shop", tables: [collection("orders")] }],
    fetchedAt: new Date().toISOString(),
  };
}

function catalog(...connections: ConnectionCatalog[]): Catalog {
  return { connections, virtualFks: [] } as unknown as Catalog;
}

describe("collectionFieldColumns", () => {
  it("expands nested objects and array elements only down to the requested depth", () => {
    expect(names(1)).toEqual(["_id", "status", "customer", "items"]);
    expect(names(2)).toEqual(["_id", "status", "customer", "customer.name", "customer.address", "items", "items[].sku", "items[].qty"]);
    expect(names(3)).toContain("customer.address.city");
    expect(names(3)).not.toContain("customer.address.geo.lat");
  });

  it("notes presence, array sizes, and where more fields sit below the depth", () => {
    const byName = new Map(collectionFieldColumns(docs, 1).map((c) => [c.name, c]));
    expect(byName.get("items")?.udtName).toBe("array<object>");
    expect(byName.get("items")?.comment).toContain("avg 1 items");
    expect(byName.get("customer")?.comment).toContain("more fields at depth 2");
    expect(byName.get("status")?.udtName).toBe("string|null");
    expect(byName.get("customer.address")).toBeUndefined();
  });

  it("keeps nested fields under their parent even when a later document introduces them", () => {
    const later = [
      { a: 1, settings: { theme: "dark" } },
      { a: 2, b: 3, settings: { name: "x" } },
    ];
    expect(collectionFieldColumns(later, 2).map((c) => c.name)).toEqual(["a", "settings", "settings.theme", "settings.name", "b"]);
  });

  it("renders as DBML like any other table", () => {
    const dbml = connectionToDBML(conn("shop", "mongo"), { tables: [collectionFieldTable(collection("orders"), docs, 2)] });
    expect(dbml).toContain('"customer.address" object');
    expect(dbml).toContain('"items[].sku" string');
  });
});

describe("native MongoDB only for a single MongoDB connection", () => {
  it("forces the mongo dialect for exactly one MongoDB connection", () => {
    expect(resolveForcedConnection(catalog(conn("shop", "mongo")), ["shop"])).toEqual({ name: "shop", target: "single", dialect: "mongo" });
  });

  it("stays on federated SQL when MongoDB is one of several connections", () => {
    expect(resolveForcedConnection(catalog(conn("shop", "mongo"), conn("pg", "postgres")), ["shop", "pg"])).toBeNull();
  });

  it("lets the tools and the prompt agree on MongoDB scope", () => {
    const single = catalog(conn("shop", "mongo"));
    expect(isMongoScope(single)).toBe(true);
    expect(isMongoScope(new OnDemandCatalog(single, ["shop"]))).toBe(true);
    expect(isMongoScope(catalog(conn("shop", "mongo"), conn("pg", "postgres")))).toBe(false);
    expect(isMongoScope(catalog(conn("pg", "postgres")))).toBe(false);
  });

  it("stays on SQL for a MongoDB connection whose catalog failed to load, in tools and prompt alike", () => {
    const broken = catalog({ ...conn("shop", "mongo"), error: "unreachable" });
    expect(isMongoScope(broken)).toBe(false);
    expect(resolveForcedConnection(broken, ["shop"])).toBeNull();
  });

  it("swaps the SQL rules for the MongoDB ones", () => {
    const skeleton: Skeleton = { text: "", complete: true, coveredTables: new Set() };
    const args = { skeleton, rules: "", finalToolName: "submit_plan", maxExplorationSteps: 4 };
    const forced = { name: "shop", target: "single", dialect: "mongo" } as const;
    expect(systemPrompt({ ...args, forced })).toContain("one read-only MongoDB shell command");
    expect(systemPrompt({ ...args, forced })).not.toContain("SELECT only");
    expect(systemPrompt(args)).toContain("SELECT only");
  });
});
