import { describe, it, expect } from "vitest";
import type { Panel } from "@/lib/types";
import { batchQueryGroups, groupPanelQueries } from "@/lib/ai/index-doctor-batches";

function panel(id: string, sql: string): Panel {
  return {
    id,
    dashboardId: "d1",
    title: id,
    connections: ["main"],
    x: 0,
    y: 0,
    w: 4,
    h: 4,
    spec: { query: { target: "single", sql, dialect: "postgres" }, view: { kind: "table" } },
  };
}

describe("groupPanelQueries", () => {
  it("sends identical SQL once, keeping every panel that uses it", () => {
    const groups = groupPanelQueries([
      panel("a", "SELECT * FROM orders WHERE status = 'open'"),
      panel("b", "SELECT *\n  FROM orders\n WHERE status = 'open';"),
      panel("c", "SELECT count(*) FROM users"),
      panel("d", "   "),
    ]);
    expect(groups.map((g) => [g.id, g.panels.map((p) => p.id)])).toEqual([
      ["q1", ["a", "b"]],
      ["q2", ["c"]],
    ]);
  });
});

describe("batchQueryGroups", () => {
  it("splits 1000 distinct queries by the query-count limit", () => {
    const groups = groupPanelQueries(Array.from({ length: 1000 }, (_, i) => panel(`p${i}`, `SELECT * FROM t WHERE id = ${i}`)));
    const batches = batchQueryGroups(groups, { maxQueries: 20, maxChars: 1_000_000 });
    expect(batches).toHaveLength(50);
    expect(batches.flat()).toHaveLength(1000);
  });

  it("starts a new batch before exceeding the character budget, but never leaves a query out", () => {
    const groups = groupPanelQueries([panel("a", "x".repeat(600)), panel("b", "y".repeat(600)), panel("c", "z".repeat(2000))]);
    const batches = batchQueryGroups(groups, { maxQueries: 20, maxChars: 1000 });
    expect(batches.map((b) => b.map((g) => g.id))).toEqual([["q1"], ["q2"], ["q3"]]);
  });
});
