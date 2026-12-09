import { describe, expect, it } from "vitest";
import { BSON, Binary, Decimal128, Int32, Long, ObjectId, Timestamp, Double } from "mongodb";
import { bsonScalar, childPath, isContainer, keyValue, maskPaths, toRelaxed } from "@/components/browse/bson-value";

function canonical(value: unknown): unknown {
  return BSON.EJSON.serialize({ v: value }, { relaxed: false }).v;
}

describe("bsonScalar", () => {
  it("labels every BSON type the driver returns with promoteValues off", () => {
    const id = new ObjectId("65f1c2a0b1c2d3e4f5a6b7c8");
    expect(bsonScalar(canonical(id), true)).toEqual({ kind: "objectId", text: "ObjectId('65f1c2a0b1c2d3e4f5a6b7c8')" });
    expect(bsonScalar(canonical(new Date("2026-12-08T10:41:00Z")), true)).toEqual({ kind: "date", text: "2026-12-08T10:41:00.000Z" });
    expect(bsonScalar(canonical(new Int32(5)), true)).toEqual({ kind: "int", text: "5" });
    expect(bsonScalar(canonical(Long.fromString("9007199254740993")), true)).toEqual({ kind: "long", text: "9007199254740993" });
    expect(bsonScalar(canonical(new Double(1.5)), true)).toEqual({ kind: "double", text: "1.5" });
    expect(bsonScalar(canonical(Decimal128.fromString("129.90")), true)).toEqual({ kind: "decimal", text: "129.90" });
    expect(bsonScalar(canonical(/ab+/i), true)).toEqual({ kind: "regex", text: "/ab+/i" });
    expect(bsonScalar(canonical(new Timestamp({ t: 1, i: 2 })), true)).toEqual({ kind: "timestamp", text: "Timestamp({ t: 1, i: 2 })" });
  });

  it("shows UUID binaries as UUIDs and other binaries truncated", () => {
    const uuid = new Binary(Buffer.from("0123456789abcdef0123456789abcdef", "hex"), Binary.SUBTYPE_UUID);
    expect(bsonScalar(canonical(uuid), true)).toEqual({ kind: "uuid", text: "UUID('01234567-89ab-cdef-0123-456789abcdef')" });
    expect(bsonScalar(canonical(new Binary(Buffer.from("hi"))), true)).toEqual({ kind: "binary", text: "Binary('aGk=', 0)" });
  });

  it("keeps dates outside the relaxed range", () => {
    expect(bsonScalar(canonical(new Date("1960-01-01T00:00:00Z")), true)?.text).toBe("1960-01-01T00:00:00.000Z");
  });

  it("treats plain JSON values as scalars and documents as containers", () => {
    expect(bsonScalar("x", true)).toEqual({ kind: "string", text: "x" });
    expect(bsonScalar(null, true)).toEqual({ kind: "null", text: "null" });
    expect(bsonScalar(true, true)).toEqual({ kind: "boolean", text: "true" });
    expect(bsonScalar({ a: 1 }, true)).toBeNull();
    expect(isContainer({ a: 1 }, true)).toBe(true);
    expect(isContainer([1], true)).toBe(true);
    expect(isContainer({ $oid: "65f1c2a0b1c2d3e4f5a6b7c8" }, true)).toBe(false);
  });

  it("does not claim a BSON width for plain JSON numbers", () => {
    expect(bsonScalar(3000000000, false)).toEqual({ kind: "number", text: "3000000000" });
    expect(bsonScalar(1.5, true)).toEqual({ kind: "number", text: "1.5" });
  });

  it("leaves $-keyed objects alone outside MongoDB", () => {
    expect(bsonScalar({ $date: "2020-01-01" }, false)).toBeNull();
    expect(isContainer({ $minKey: 1 }, false)).toBe(true);
  });

  it("does not mistake a user field that starts with $ for a BSON wrapper", () => {
    expect(bsonScalar({ $unknown: 1 }, true)).toBeNull();
    expect(isContainer({ $unknown: 1 }, true)).toBe(true);
  });
});

describe("toRelaxed", () => {
  it("turns canonical numbers and dates into readable JSON without losing precision", () => {
    const doc = canonical({
      i: new Int32(5),
      d: new Double(1.5),
      safe: Long.fromNumber(7),
      big: Long.fromString("9007199254740993"),
      at: new Date("2026-12-08T10:41:00Z"),
      nested: [{ n: new Int32(1) }],
    });
    expect(toRelaxed(doc)).toEqual({
      i: 5,
      d: 1.5,
      safe: 7,
      big: { $numberLong: "9007199254740993" },
      at: { $date: "2026-12-08T10:41:00.000Z" },
      nested: [{ n: 1 }],
    });
  });
});

describe("keyValue", () => {
  it("gives the record page the same key the grid uses", () => {
    expect(keyValue(canonical(new ObjectId("65f1c2a0b1c2d3e4f5a6b7c8")))).toBe("65f1c2a0b1c2d3e4f5a6b7c8");
    expect(keyValue(canonical(new Int32(42)))).toBe(42);
    expect(keyValue(canonical(Long.fromString("9007199254740993")))).toBe("9007199254740993");
    expect(keyValue(canonical(Decimal128.fromString("1.5")))).toBe("1.5");
    expect(keyValue(canonical(new Binary(Buffer.from("hi"))))).toBe("aGk=");
    expect(keyValue(canonical(new Date("2026-12-08T10:41:00Z")))).toBe("2026-12-08T10:41:00.000Z");
    expect(keyValue("slug")).toBe("slug");
  });
});

describe("maskPaths", () => {
  it("masks redacted fields, including inside arrays, and leaves the rest", () => {
    const doc = { email: "a@b.c", profile: { ssn: "123" }, cards: [{ pan: "4111" }, { pan: "5500" }], name: "Ada" };
    const masked = maskPaths(doc, new Set(["email", "profile.ssn", "cards.pan"]), () => "***", true);
    expect(masked).toEqual({ email: "***", profile: { ssn: "***" }, cards: [{ pan: "***" }, { pan: "***" }], name: "Ada" });
  });

  it("uses Mongo dotted paths, which skip array indexes", () => {
    expect(childPath("", "a", false)).toBe("a");
    expect(childPath("a", "b", false)).toBe("a.b");
    expect(childPath("items", "0", true)).toBe("items");
  });
});
