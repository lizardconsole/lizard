import { describe, it, expect } from "vitest";
import { appendRow, hiddenPanelIds, insertPanelInRow, panelsInRow, removeRow } from "@/lib/dashboard-rows";
import type { DashboardRow, Panel } from "@/lib/types";

function panel(id: string, y: number, h = 4, x = 0, w = 6): Panel {
  return { id, dashboardId: "d", title: id, connections: [], spec: {} as Panel["spec"], x, y, w, h } as Panel;
}

function row(id: string, y: number, collapsed = false): DashboardRow {
  return { id, title: id, y, collapsed };
}

function twoRows() {
  return { rows: [row("a", 0), row("b", 5)], panels: [panel("p1", 1), panel("p2", 6)] };
}

describe("row membership", () => {
  it("claims the panels between a row and the next one down", () => {
    const s = twoRows();
    expect(panelsInRow(s.rows, s.panels, s.rows[0]!).map((p) => p.id)).toEqual(["p1"]);
    expect(panelsInRow(s.rows, s.panels, s.rows[1]!).map((p) => p.id)).toEqual(["p2"]);
  });

  it("leaves panels above the first row ungrouped", () => {
    const rows = [row("a", 10)];
    const panels = [panel("above", 0), panel("below", 11)];
    expect(panelsInRow(rows, panels, rows[0]!).map((p) => p.id)).toEqual(["below"]);
  });
});

describe("hiding", () => {
  it("hides only the panels of rows that are collapsed", () => {
    const s = twoRows();
    expect(hiddenPanelIds(s.rows, s.panels, (r) => r.id === "a")).toEqual(new Set(["p1"]));
  });

  it("hides nothing when no row is collapsed", () => {
    const s = twoRows();
    expect(hiddenPanelIds(s.rows, s.panels, () => false).size).toBe(0);
  });

  it("never moves a panel to hide it", () => {
    const s = twoRows();
    hiddenPanelIds(s.rows, s.panels, () => true);
    expect(s.panels.map((p) => p.y)).toEqual([1, 6]);
  });
});

describe("deleting a row", () => {
  it("keeps its panels by default", () => {
    const after = removeRow(twoRows(), "a", false);
    expect(after.rows.map((r) => r.id)).toEqual(["b"]);
    expect(after.panels.map((p) => p.id)).toEqual(["p1", "p2"]);
  });

  it("can delete its panels with it", () => {
    const after = removeRow(twoRows(), "a", true);
    expect(after.rows.map((r) => r.id)).toEqual(["b"]);
    expect(after.panels.map((p) => p.id)).toEqual(["p2"]);
  });
});

describe("adding a panel to a specific row", () => {
  it("lands at the end of that row's band and pushes what's below it down", () => {
    const after = insertPanelInRow(twoRows(), "a", panel("new", 0));
    expect(after.panels.find((p) => p.id === "new")).toMatchObject({ x: 0, y: 5 });
    expect(after.rows.find((r) => r.id === "b")!.y).toBe(9);
    expect(after.panels.find((p) => p.id === "p2")!.y).toBe(10);
  });

  it("puts the first panel of an empty row directly under its header", () => {
    const state = { rows: [row("a", 0), row("b", 1)], panels: [] as Panel[] };
    const after = insertPanelInRow(state, "a", panel("new", 0));
    expect(after.panels[0]).toMatchObject({ y: 1 });
    expect(after.rows.find((r) => r.id === "b")!.y).toBe(5);
  });
});

describe("adding a row", () => {
  it("lands below everything already on the grid", () => {
    const after = appendRow(twoRows(), "New row");
    expect(after.rows.at(-1)).toMatchObject({ title: "New row", y: 10, collapsed: false });
  });
});
