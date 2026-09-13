import { describe, it, expect } from "vitest";
import { matchTagSuggestions } from "@/components/ui/tags-input";

const TAGS = ["billing", "bill-run", "non-prod", "prod", "pci"];

describe("matchTagSuggestions", () => {
  it("matches a prefix", () => {
    expect(matchTagSuggestions(TAGS, [], "bill")).toEqual(["billing", "bill-run"]);
    expect(matchTagSuggestions(TAGS, [], "p")).toEqual(["prod", "pci"]);
  });

  it("does not match mid-string", () => {
    expect(matchTagSuggestions(TAGS, [], "prod")).toEqual(["prod"]);
    expect(matchTagSuggestions(TAGS, [], "ling")).toEqual([]);
  });

  it("is case-insensitive", () => {
    expect(matchTagSuggestions(TAGS, [], "BILL")).toEqual(["billing", "bill-run"]);
    expect(matchTagSuggestions(["Billing"], [], "bil")).toEqual(["Billing"]);
  });

  it("returns everything unselected for an empty search", () => {
    expect(matchTagSuggestions(TAGS, [], "")).toEqual(TAGS);
    expect(matchTagSuggestions(TAGS, [], "   ")).toEqual(TAGS);
  });

  it("excludes tags already selected", () => {
    expect(matchTagSuggestions(TAGS, ["billing"], "bill")).toEqual(["bill-run"]);
    expect(matchTagSuggestions(TAGS, ["prod", "pci"], "p")).toEqual([]);
  });

  it("ignores surrounding whitespace in the search", () => {
    expect(matchTagSuggestions(TAGS, [], "  bill ")).toEqual(["billing", "bill-run"]);
  });
});
