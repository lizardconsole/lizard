import { describe, it, expect } from "vitest";
import { decode, encode, rawEquals } from "@/lib/query-param-encoders";

describe("decode", () => {
  it("reads a plain string from the first raw value, defaulting to empty", () => {
    expect(decode(undefined, ["hello"])).toBe("hello");
    expect(decode(undefined, [])).toBe("");
    expect(decode(String, ["hello"])).toBe("hello");
  });

  it("decodes Boolean as literal 'true', anything else is false", () => {
    expect(decode(Boolean, ["true"])).toBe(true);
    expect(decode(Boolean, ["false"])).toBe(false);
    expect(decode(Boolean, [])).toBe(false);
  });

  it("decodes Number, defaulting a missing/non-numeric value to 0", () => {
    expect(decode(Number, ["5"])).toBe(5);
    expect(decode(Number, ["-3.5"])).toBe(-3.5);
    expect(decode(Number, [])).toBe(0);
    expect(decode(Number, [""])).toBe(0);
    expect(decode(Number, ["abc"])).toBe(0);
  });

  it("decodes Array as the raw list itself", () => {
    expect(decode(Array, ["a", "b"])).toEqual(["a", "b"]);
    expect(decode(Array, [])).toEqual([]);
  });
});

describe("encode", () => {
  it("encodes a plain string, treating empty as unset", () => {
    expect(encode(undefined, "hello")).toEqual(["hello"]);
    expect(encode(undefined, "")).toBeNull();
    expect(encode(undefined, undefined)).toBeNull();
  });

  it("encodes Boolean, false and absent both unset the key", () => {
    expect(encode(Boolean, true)).toEqual(["true"]);
    expect(encode(Boolean, false)).toBeNull();
    expect(encode(Boolean, undefined)).toBeNull();
  });

  it("encodes Number, 0 and non-finite both unset the key", () => {
    expect(encode(Number, 5)).toEqual(["5"]);
    expect(encode(Number, 0)).toBeNull();
    expect(encode(Number, NaN)).toBeNull();
    expect(encode(Number, undefined)).toBeNull();
  });

  it("encodes Array, an empty or absent array unsets the key", () => {
    expect(encode(Array, ["a", "b"])).toEqual(["a", "b"]);
    expect(encode(Array, [])).toBeNull();
    expect(encode(Array, undefined)).toBeNull();
    expect(encode(Array, null)).toBeNull();
  });
});

describe("rawEquals", () => {
  it("treats a null/undefined value as an empty list", () => {
    expect(rawEquals(null, [])).toBe(true);
    expect(rawEquals(undefined, [])).toBe(true);
    expect(rawEquals(null, ["a"])).toBe(false);
  });

  it("compares element by element, order and length both matter", () => {
    expect(rawEquals(["a", "b"], ["a", "b"])).toBe(true);
    expect(rawEquals(["a", "b"], ["b", "a"])).toBe(false);
    expect(rawEquals(["a"], ["a", "b"])).toBe(false);
  });
});
