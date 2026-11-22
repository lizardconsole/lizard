import { describe, it, expect } from "vitest";

const { parseDashboardOutline } = await import("@/app/api/ai/dashboard/plan-schema");

function brief(title: string, extra: Record<string, unknown> = {}) {
  return {
    title,
    chartType: "bar",
    intent: "Order count per status.",
    tables: ["orders"],
    w: 6,
    h: 6,
    ...extra,
  };
}

function textVar(name: string, label: string) {
  return { name, label, type: "text", value: "" };
}

function parse(variables: unknown[]) {
  return parseDashboardOutline({ name: "D", panels: [brief("Orders")], variables, datetime: null });
}

describe("duplicate variable names", () => {
  it("keeps only the first definition and says so", () => {
    const { outline, warnings } = parse([textVar("status", "Status"), textVar("status", "Status again")]);
    expect(outline.variables.map((v) => v.name)).toEqual(["status"]);
    expect(outline.variables[0]!.label).toBe("Status");
    expect(warnings.join(" ")).toMatch(/duplicate variable "status"/);
  });

  it("leaves distinct names alone", () => {
    const { outline, warnings } = parse([textVar("status", "Status"), textVar("country", "Country")]);
    expect(outline.variables.map((v) => v.name)).toEqual(["status", "country"]);
    expect(warnings).toEqual([]);
  });

  it("still drops an invalid variable independently of deduping", () => {
    const { outline, warnings } = parse([textVar("status", "Status"), { name: "!bad", label: "x", type: "text" }]);
    expect(outline.variables.map((v) => v.name)).toEqual(["status"]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toMatch(/duplicate/);
  });
});
