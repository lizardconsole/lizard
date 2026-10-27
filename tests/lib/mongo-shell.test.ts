import { describe, it, expect } from "vitest";
import { Decimal128, Long, ObjectId } from "mongodb";
import { parseMongoShell } from "@/app/api/database/mongo/shell";
import { GuardError } from "@/lib/guard/guard-error";

describe("parseMongoShell", () => {
  it("parses find with relaxed object syntax and cursor chain", () => {
    const cmd = parseMongoShell(
      `db.users.find({ status: "active", age: { $gte: 18 } }, { name: 1 }).sort({ createdAt: -1 }).skip(5).limit(20);`,
    );
    expect(cmd.collection).toBe("users");
    expect(cmd.method).toBe("find");
    expect(cmd.args).toEqual([{ status: "active", age: { $gte: 18 } }, { name: 1 }]);
    expect(cmd.cursor).toEqual([
      { method: "sort", args: [{ createdAt: -1 }] },
      { method: "skip", args: [5] },
      { method: "limit", args: [20] },
    ]);
  });

  it("parses aggregate pipelines with single quotes, trailing commas and comments", () => {
    const cmd = parseMongoShell(`
      // revenue by status
      db.orders.aggregate([
        { $match: { 'total': { $gt: 10.5 } } },
        /* group */ { $group: { _id: "$status", n: { $sum: 1 }, }, },
      ])
    `);
    expect(cmd.method).toBe("aggregate");
    expect(cmd.args[0]).toEqual([{ $match: { total: { $gt: 10.5 } } }, { $group: { _id: "$status", n: { $sum: 1 } } }]);
  });

  it("supports dotted collection names, getCollection and bracket access", () => {
    expect(parseMongoShell("db.logs.archive.find()").collection).toBe("logs.archive");
    expect(parseMongoShell('db.getCollection("my-coll").countDocuments({})').collection).toBe("my-coll");
    expect(parseMongoShell("db['weird name'].distinct('status')").collection).toBe("weird name");
  });

  it("builds BSON values from shell helpers", () => {
    const id = "64b7f0c2a1b2c3d4e5f60718";
    const cmd = parseMongoShell(
      `db.t.find({ _id: ObjectId("${id}"), at: ISODate("2026-01-02T03:04:05Z"), d: new Date(0), big: NumberLong("9007199254740993"), dec: NumberDecimal("1.10"), name: /^ad/i })`,
    );
    const filter = cmd.args[0] as Record<string, unknown>;
    expect(filter._id).toBeInstanceOf(ObjectId);
    expect(String(filter._id)).toBe(id);
    expect((filter.at as Date).toISOString()).toBe("2026-01-02T03:04:05.000Z");
    expect((filter.d as Date).getTime()).toBe(0);
    expect(filter.big).toBeInstanceOf(Long);
    expect(String(filter.big)).toBe("9007199254740993");
    expect(filter.dec).toBeInstanceOf(Decimal128);
    expect(filter.name).toEqual(/^ad/i);
  });

  it("rejects write methods and unknown cursor methods", () => {
    expect(() => parseMongoShell("db.users.deleteMany({})")).toThrow(GuardError);
    expect(() => parseMongoShell("db.users.insertOne({ a: 1 })")).toThrow(GuardError);
    expect(() => parseMongoShell("db.users.find().forEach(printjson)")).toThrow(GuardError);
    expect(() => parseMongoShell("db.dropDatabase()")).toThrow(GuardError);
  });

  it("rejects write and server-side JavaScript operators anywhere in the arguments", () => {
    expect(() => parseMongoShell('db.o.aggregate([{ $match: {} }, { $out: "copy" }])')).toThrow(/\$out/);
    expect(() => parseMongoShell('db.o.aggregate([{ $merge: { into: "x" } }])')).toThrow(/\$merge/);
    expect(() => parseMongoShell('db.o.find({ $where: "this.a > 1" })')).toThrow(/\$where/);
    expect(() => parseMongoShell('db.o.find({ a: { $expr: { $function: { body: "x", args: [], lang: "js" } } } })')).toThrow(/\$function/);
  });

  it("rejects multiple commands, variables and code", () => {
    expect(() => parseMongoShell("db.a.find(); db.b.drop()")).toThrow(/single command/);
    expect(() => parseMongoShell("db.a.find({ x: someVar })")).toThrow(/variables/);
    expect(() => parseMongoShell("db.a.find({ x: eval('1') })")).toThrow(/Unsupported function/);
    expect(() => parseMongoShell("users.find()")).toThrow(/db\.<collection>/);
  });

  it("reports the line and column of syntax errors", () => {
    expect(() => parseMongoShell("db.users.find({\n  a: 1,\n  b: }")).toThrow(/line 3, column/);
  });
});
