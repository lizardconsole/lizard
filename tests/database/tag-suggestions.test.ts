// Tag suggestions match on prefix only. Keeping that pinned matters because
// it's the shape that stays indexable (`LIKE 'text%'`) if the lookup ever moves
// server-side — a substring match would quietly become unindexable.
import { describe, it, expect } from "vitest";
import { matchTagSuggestions } from "@/components/ui/tags-input";

const TAGS = ["billing", "bill-run", "non-prod", "prod", "pci"];

describe("matchTagSuggestions", () => {
  it("matches a prefix", () => {
    expect(matchTagSuggestions(TAGS, [], "bill")).toEqual(["billing", "bill-run"]);
    expect(matchTagSuggestions(TAGS, [], "p")).toEqual(["prod", "pci"]);
  });

  it("does not match mid-string", () => {
    // The point of prefix-only: `prod` must not drag in `non-prod`, which would
    // push the tag actually being typed down the list.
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
