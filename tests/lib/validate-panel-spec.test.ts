import { describe, it, expect } from "vitest";
import type { BlockSpec } from "@/lib/types";
import { validatePanelSpec } from "@/app/(app)/dashboards/[id]/validate-panel-spec";

const valid: BlockSpec = {
  title: "Orders",
  query: { target: "single", connections: ["main"], sql: "SELECT 1", dialect: "postgres" },
  view: { kind: "table" },
};

describe("validatePanelSpec", () => {
  it("accepts a valid panel", () => {
    expect(() => validatePanelSpec(valid)).not.toThrow();
  });

  it("accepts chart panels stored with null optional fields", () => {
    const stored = {
      ...valid,
      view: { kind: "chart", chartType: "bar", xField: null, yFields: ["total"], seriesField: null, thresholds: null },
    } as unknown as BlockSpec;
    expect(() => validatePanelSpec(stored)).not.toThrow();
  });

  it("rejects an invalid panel with a readable message naming the field", () => {
    const broken = { ...valid, query: { ...valid.query, connections: "main" } } as unknown as BlockSpec;
    expect(() => validatePanelSpec(broken)).toThrow(/^This panel can't be saved: query\.connections/);
  });
});
