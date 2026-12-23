import { describe, it, expect, vi } from "vitest";
import type { ConnectionConfig } from "@/lib/types";

interface FakeIndex {
  name: string;
  key: Record<string, number>;
  unique?: boolean;
}

const docs = [
  { _id: "o1", customer: { id: 1, city: "Pune" }, linkedOrders: [{ orderId: 7, status: "paid" }] },
  { _id: "o2", customer: { id: 2, city: "Goa" }, linkedOrders: [{ orderId: 8, status: "open" }] },
];

const indexes: FakeIndex[] = [
  { name: "_id_", key: { _id: 1 } },
  { name: "linked_orders", key: { "linkedOrders.orderId": 1, "linkedOrders.status": 1 } },
  { name: "customer_city", key: { "customer.city": 1, "customer.id": 1 } },
];

vi.mock("@/app/api/database/mongo/client", () => ({
  READ_MAX_TIME_MS: 1000,
  async getMongoDb() {
    return {
      listCollections() {
        return { toArray: async () => [{ name: "orders", type: "collection" }] };
      },
      collection() {
        return {
          aggregate: () => ({ toArray: async () => docs }),
          find: () => ({ toArray: async () => docs }),
          estimatedDocumentCount: async () => docs.length,
          indexes: async () => indexes,
        };
      },
    };
  },
}));

const { introspectMongo } = await import("@/app/api/database/mongo/introspect");
const { tablesToDbml } = await import("@/lib/introspect/dbml");

const conn = { id: "c1", name: "events", engine: "mongo", database: "events" } as ConnectionConfig;

describe("introspectMongo indexes", () => {
  it("collapses compound keys inside an array field to one column", async () => {
    const catalog = await introspectMongo(conn);
    const table = catalog.schemas[0]!.tables[0]!;

    expect(table.indexes.find((i) => i.name === "linked_orders")?.columns).toEqual(["linkedOrders"]);
    expect(() => tablesToDbml([{ ...table, schema: null }])).not.toThrow();
  });

  it("collapses compound keys inside a sub-document to its root column", async () => {
    const catalog = await introspectMongo(conn);
    const table = catalog.schemas[0]!.tables[0]!;

    expect(table.indexes.find((i) => i.name === "customer_city")?.columns).toEqual(["customer"]);
    expect(() => tablesToDbml([{ ...table, schema: null }])).not.toThrow();
  });
});
