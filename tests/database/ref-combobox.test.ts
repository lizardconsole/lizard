import { describe, it, expect } from "vitest";
import { shouldOfferFreeform, withFallbackLabel } from "@/components/browse/ref-combobox";

const OPTIONS = [
  { id: "42", label: "Acme Corp" },
  { id: "43", label: "Globex" },
];

describe("shouldOfferFreeform", () => {
  it("offers the typed text as an id when nothing matches", () => {
    expect(shouldOfferFreeform("99", OPTIONS)).toBe(true);
  });

  it("does not offer text that is already a real option's label", () => {
    expect(shouldOfferFreeform("Acme Corp", OPTIONS)).toBe(false);
  });

  it("does not offer text that is already a real option's id", () => {
    expect(shouldOfferFreeform("42", OPTIONS)).toBe(false);
  });

  it("ignores surrounding whitespace when matching", () => {
    expect(shouldOfferFreeform("  Acme Corp  ", OPTIONS)).toBe(false);
  });

  it("offers nothing for empty or whitespace-only input", () => {
    expect(shouldOfferFreeform("", OPTIONS)).toBe(false);
    expect(shouldOfferFreeform("   ", OPTIONS)).toBe(false);
  });
});

describe("withFallbackLabel", () => {
  it("keeps a real label", () => {
    expect(withFallbackLabel({ id: "42", label: "Acme Corp" })).toEqual({ id: "42", label: "Acme Corp" });
  });

  it("falls back to the id when the display column is empty", () => {
    expect(withFallbackLabel({ id: "42", label: "" })).toEqual({ id: "42", label: "42" });
    expect(withFallbackLabel({ id: "42", label: "   " })).toEqual({ id: "42", label: "42" });
  });
});
