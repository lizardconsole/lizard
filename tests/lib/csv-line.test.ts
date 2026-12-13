import { describe, it, expect } from "vitest";
import { parseCsvLine, toCsvLine } from "@/lib/csv";

describe("csv widget values", () => {
  it("splits a line into its raw values", () => {
    expect(parseCsvLine("590,619,875")).toEqual(["590", "619", "875"]);
    expect(parseCsvLine("red, green,,blue")).toEqual(["red", " green", "", "blue"]);
    expect(parseCsvLine("")).toEqual([]);
  });

  it("keeps quoted values containing commas and quotes together", () => {
    expect(parseCsvLine('red,"dark, blue","say ""hi"""')).toEqual(["red", "dark, blue", 'say "hi"']);
  });

  it("quotes values that need it when joining", () => {
    expect(toCsvLine(["red", "dark, blue", 'say "hi"'])).toBe('red,"dark, blue","say ""hi"""');
  });

  it("round-trips through join and parse", () => {
    const values = ["a", "b, c", 'd "e"'];
    expect(parseCsvLine(toCsvLine(values))).toEqual(values);
  });
});
