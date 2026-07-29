import { describe, it, expect } from "vitest";
import { ObjectId } from "mongodb";
import { coerceValue } from "@/app/api/database/mongo/filters";
import { matchTargetFor } from "@/lib/data/search-match";
import { isMongoId } from "@/lib/utils";
import type { ColumnInfo, TableInfo } from "@/lib/types";

const HEX = "507f1f77bcf86cd799439011";

function col(name: string, udtName: string): ColumnInfo {
  return { name, udtName, dataType: udtName, enumValues: null, nullable: true, ordinal: 1 } as unknown as ColumnInfo;
}

function collection(columns: ColumnInfo[], indexed = columns.map((c) => c.name)): TableInfo {
  return {
    schema: "app",
    name: "docs",
    kind: "table",
    comment: null,
    rowEstimate: 10,
    columns,
    primaryKey: ["_id"],
    foreignKeys: [],
    uniqueConstraints: [],
    checkConstraints: [],
    indexedColumns: indexed,
  } as unknown as TableInfo;
}

describe("isMongoId", () => {
  it("recognizes the 24-hex wire form only", () => {
    expect(isMongoId(HEX)).toBe(true);
    expect(isMongoId(HEX.toUpperCase())).toBe(true);
    expect(isMongoId("507f1f77bcf86cd79943901")).toBe(false); // 23 chars
    expect(isMongoId("zzzf1f77bcf86cd799439011")).toBe(false);
    expect(isMongoId(123)).toBe(false);
    expect(isMongoId(null)).toBe(false);
  });
});

describe("mongo value coercion", () => {
  it("converts a hex string to an ObjectId when the field stores ObjectIds", () => {
    const table = collection([col("_id", "objectid")]);
    expect(coerceValue(table, "_id", HEX)).toBeInstanceOf(ObjectId);
  });

  it("leaves a string-keyed _id alone even when it looks like an ObjectId", () => {
    // The collection the sampler saw keys on a 24-char hex *string*. Converting
    // it would build a filter matching an ObjectId the collection never stores,
    // so every get/update/delete reported "Row not found".
    const table = collection([col("_id", "text")]);
    expect(coerceValue(table, "_id", HEX)).toBe(HEX);
  });

  it("still guesses for an _id the sampler never saw", () => {
    expect(coerceValue(collection([]), "_id", HEX)).toBeInstanceOf(ObjectId);
  });

  it("coerces non-_id fields by their sampled type", () => {
    const table = collection([col("owner_id", "objectid"), col("age", "int8"), col("at", "timestamp")]);
    expect(coerceValue(table, "owner_id", HEX)).toBeInstanceOf(ObjectId);
    expect(coerceValue(table, "age", "42")).toBe(42);
    expect(coerceValue(table, "at", "2026-07-28T00:00:00.000Z")).toBeInstanceOf(Date);
  });
});

describe("search targeting for ObjectId columns", () => {
  const table = collection([col("_id", "objectid"), col("name", "text"), col("age", "int8")]);

  it("matches an ObjectId term against objectid columns, exactly", () => {
    const hit = matchTargetFor(table, HEX, ["_id"]).columns.find((c) => c.col.name === "_id");
    expect(hit).toBeDefined();
    expect(hit!.mode).toBe("exact");
  });

  it("keeps numeric columns in play for an all-digit 24-char term", () => {
    const digits = "1".repeat(24);
    const names = matchTargetFor(table, digits, ["_id"]).columns.map((c) => c.col.name);
    expect(names).toContain("_id");
    expect(names).toContain("age");
  });

  it("ignores objectid columns for a term that isn't one", () => {
    const names = matchTargetFor(table, "alice", ["_id"]).columns.map((c) => c.col.name);
    expect(names).toEqual(["name"]);
  });

  it("skips an unindexed objectid column, like every other column", () => {
    const unindexed = collection([col("_id", "objectid"), col("name", "text")], ["name"]);
    const names = matchTargetFor(unindexed, HEX, ["_id"]).columns.map((c) => c.col.name);
    expect(names).not.toContain("_id");
  });
});
