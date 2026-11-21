import { describe, it, expect, vi } from "vitest";
import { Decimal128, Long, ObjectId } from "mongodb";
import type { ConnectionConfig } from "@/lib/types";

const stored: Record<string, unknown> = {
  ts: new Date("2026-11-01T00:00:00Z"),
  customer_id: 42,
  "linkedOrders.orderId": [{ orderId: Long.fromNumber(7) }],
};

vi.mock("@/app/api/database/mongo/client", () => ({
  READ_MAX_TIME_MS: 1000,
  async getMongoDb() {
    return {
      collection() {
        return {
          async findOne(filter: Record<string, unknown>) {
            const [path] = Object.keys(filter);
            if (path === "linkedOrders.orderId") return { linkedOrders: stored[path] };
            return path && path in stored ? { [path]: stored[path] } : null;
          },
        };
      },
    };
  },
}));

const { shellLiteral } = await import("@/lib/mongo");
const { explainEmptyMongoResult } = await import("@/app/api/database/mongo/shell");

const conn = { id: "c1", name: "events", engine: "mongo", database: "events" } as ConnectionConfig;
const signal = new AbortController().signal;

describe("shellLiteral", () => {
  it("writes BSON values in shell syntax", () => {
    const id = new ObjectId("6740a1b2c3d4e5f601234567");
    expect(
      shellLiteral({
        _id: id,
        ts: new Date("2026-11-01T00:00:00Z"),
        n: Long.fromNumber(5),
        price: Decimal128.fromString("9.50"),
        tags: ["a", 1, null],
      }),
    ).toBe(
      '{"_id": ObjectId("6740a1b2c3d4e5f601234567"), "ts": ISODate("2026-11-01T00:00:00.000Z"), "n": NumberLong("5"), "price": NumberDecimal("9.50"), "tags": ["a", 1, null]}',
    );
  });
});

describe("explainEmptyMongoResult", () => {
  it("flags string comparisons against non-string fields", async () => {
    const hints = await explainEmptyMongoResult(conn, 'db.page_views.find({ ts: { $gte: "2026-11-01" }, path: "/" })', signal);
    expect(hints).toEqual([
      '"ts" is stored as values like ISODate("2026-11-01T00:00:00.000Z"), but the query compares it with the string "2026-11-01".',
    ]);
  });

  it("reads leading $match stages, $in lists and $or branches", async () => {
    const script = 'db.carts.aggregate([{ $match: { $or: [{ customer_id: { $in: ["42"] } }] } }, { $group: { _id: "$status" } }])';
    const hints = await explainEmptyMongoResult(conn, script, signal);
    expect(hints).toEqual(['"customer_id" is stored as values like 42, but the query compares it with the string "42".']);
  });

  it("follows dotted paths through arrays", async () => {
    const hints = await explainEmptyMongoResult(conn, 'db.carts.countDocuments({ "linkedOrders.orderId": "7" })', signal);
    expect(hints).toEqual([
      '"linkedOrders.orderId" is stored as values like NumberLong("7"), but the query compares it with the string "7".',
    ]);
  });

  it("stays quiet when compared fields are strings", async () => {
    expect(await explainEmptyMongoResult(conn, 'db.page_views.find({ path: "/" })', signal)).toEqual([]);
  });
});
