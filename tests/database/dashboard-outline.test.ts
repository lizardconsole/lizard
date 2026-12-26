import { describe, it, expect } from "vitest";
import type { DashboardOutline, DashboardPanelBrief, DashboardVariable, PanelDraft } from "@/lib/types";

const { parseDashboardOutline } = await import("@/app/api/ai/dashboard/plan-schema");
const { dashboardExport, queuedDraft, readyPanels } = await import("@/app/(app)/dashboards/generate/draft-export");
const { pruneUnusedVariables } = await import("@/lib/dashboard-variables");

function brief(title: string, extra: Partial<DashboardPanelBrief> = {}): DashboardPanelBrief {
  return { id: title, title, chartType: "bar", intent: `${title} per status.`, tables: ["orders"], w: 6, h: 6, ...extra };
}

function panel(title: string, sql: string): PanelDraft {
  return {
    title,
    connections: ["orders_service"],
    spec: { query: { target: "single", sql, dialect: "postgres" }, view: { kind: "table" } },
  };
}

function textVar(name: string): DashboardVariable {
  return { name, label: name, type: "text", value: "" };
}

function outline(variables: DashboardVariable[], panels: DashboardPanelBrief[]): DashboardOutline {
  return { name: "Ops", wantsDateRange: false, datetimeDefault: null, variables, panels, warnings: [] };
}

describe("parseDashboardOutline", () => {
  it("drops an invalid brief and keeps the rest", () => {
    const { outline: parsed, warnings } = parseDashboardOutline({
      name: "Ops",
      variables: [],
      panels: [brief("Orders"), { title: "Broken", chartType: "bar", w: 99, h: 6 }, brief("Revenue")],
      datetime: null,
    });
    expect(parsed.panels.map((p) => p.title)).toEqual(["Orders", "Revenue"]);
    expect(warnings.join(" ")).toMatch(/"Broken"/);
  });

  it("fails only when no brief is usable", () => {
    expect(() => parseDashboardOutline({ name: "Ops", variables: [], panels: [{ title: "x" }], datetime: null })).toThrow(
      /no usable panels/,
    );
  });
});

describe("dashboardExport", () => {
  it("saves only the panels that finished, laid out in order", () => {
    const briefs = [brief("A"), brief("B"), brief("C")];
    const drafts = briefs.map(queuedDraft);
    drafts[0] = { ...drafts[0]!, status: "ok", panel: panel("A", "SELECT 1") };
    drafts[2] = { ...drafts[2]!, status: "warning", panel: panel("C", "SELECT 3") };
    expect(readyPanels(drafts).map((p) => p.panel.title)).toEqual(["A", "C"]);

    const exported = dashboardExport(outline([], briefs), drafts);
    expect(exported.panels.map((p) => p.title)).toEqual(["A", "C"]);
    expect(exported.panels[0]?.connections).toEqual(["orders_service"]);
    expect(exported.panels.map((p) => [p.x, p.y])).toEqual([
      [0, 0],
      [6, 0],
    ]);
  });

  it("keeps only the filters the saved panels use", () => {
    const briefs = [brief("A")];
    const drafts = [
      { ...queuedDraft(briefs[0]!), status: "ok" as const, panel: panel("A", "SELECT * FROM orders WHERE status = '${status}'") },
    ];
    const exported = dashboardExport(outline([textVar("status"), textVar("unused")], briefs), drafts);
    expect(exported.variables.map((v) => v.name)).toEqual(["status"]);
  });
});

describe("pruneUnusedVariables", () => {
  it("keeps a variable that only another used variable's options query references", () => {
    const region = textVar("region");
    const city: DashboardVariable = {
      name: "city",
      label: "City",
      type: "select",
      value: "",
      source: {
        kind: "query",
        target: "single",
        connections: ["orders_service"],
        sql: "SELECT DISTINCT city FROM shops WHERE region = '${region}'",
        dialect: "postgres",
        valueField: "city",
      },
    };
    const kept = pruneUnusedVariables([region, city, textVar("unused")], ["SELECT * FROM orders WHERE city = '${city}'"]);
    expect(kept.map((v) => v.name)).toEqual(["region", "city"]);
  });
});
