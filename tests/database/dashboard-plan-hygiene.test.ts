import { describe, it, expect } from "vitest";

const { parseDashboardPlan } = await import("@/app/api/ai/dashboard/plan-schema");

function panel(title: string, extra: Record<string, unknown> = {}) {
  return {
    title,
    chartType: "bar",
    target: "single",
    connections: ["orders_service"],
    sql: "SELECT status, count(*) AS n FROM orders GROUP BY 1",
    dialect: "postgres",
    xField: "status",
    yFields: ["n"],
    seriesField: null,
    w: 6,
    h: 6,
    ...extra,
  };
}

function textVar(name: string, label: string) {
  return { name, label, type: "text", value: "", source: null, staticOptions: null };
}

function parse(variables: unknown[]) {
  return parseDashboardPlan({ name: "D", panels: [panel("Orders")], variables, datetime: null });
}

describe("duplicate variable names", () => {
  it("keeps only the first definition and says so", () => {
    const { plan, warnings } = parse([textVar("status", "Status"), textVar("status", "Status again")]);
    expect(plan.variables.map((v) => v.name)).toEqual(["status"]);
    expect(plan.variables[0].label).toBe("Status");
    expect(warnings.join(" ")).toMatch(/duplicate variable "status"/);
  });

  it("leaves distinct names alone", () => {
    const { plan, warnings } = parse([textVar("status", "Status"), textVar("country", "Country")]);
    expect(plan.variables.map((v) => v.name)).toEqual(["status", "country"]);
    expect(warnings).toEqual([]);
  });

  it("still drops an invalid variable independently of deduping", () => {
    const { plan, warnings } = parse([textVar("status", "Status"), { name: "!bad", label: "x", type: "text" }]);
    expect(plan.variables.map((v) => v.name)).toEqual(["status"]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toMatch(/duplicate/);
  });
});
