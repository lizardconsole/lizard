import { describe, it, expect } from "vitest";
import {
  appendRow,
  collapseRow,
  expandRow,
  hiddenPanelIds,
  insertPanelInRow,
  panelsInRow,
  removeRow,
} from "@/lib/dashboard-rows";
import type { DashboardRow, Panel } from "@/lib/types";

const panel = (id: string, y: number, h = 4, x = 0, w = 6): Panel =>
  ({ id, dashboardId: "d", spec: { title: id } as Panel["spec"], x, y, w, h }) as Panel;

const row = (id: string, y: number, over: Partial<DashboardRow> = {}): DashboardRow => ({
  id,
  title: id,
  y,
  collapsed: false,
  panelIds: [],
  ...over,
});

// Two rows, each with one 4-high panel under it:
//   y=0  row "a"
//   y=1  panel "p1"
//   y=5  row "b"
//   y=6  panel "p2"
const twoRows = () => ({
  rows: [row("a", 0), row("b", 5)],
  panels: [panel("p1", 1), panel("p2", 6)],
});

describe("row membership", () => {
  it("claims the panels between a row and the next one down", () => {
    const s = twoRows();
    expect(panelsInRow(s.rows, s.panels, s.rows[0]).map((p) => p.id)).toEqual(["p1"]);
    expect(panelsInRow(s.rows, s.panels, s.rows[1]).map((p) => p.id)).toEqual(["p2"]);
  });

  it("leaves panels above the first row ungrouped", () => {
    const rows = [row("a", 10)];
    const panels = [panel("above", 0), panel("below", 11)];
    expect(panelsInRow(rows, panels, rows[0]).map((p) => p.id)).toEqual(["below"]);
  });

  it("ignores the stale positions of panels another row already folded away", () => {
    // "p1" is held by the collapsed row "a" and still carries y=1, which now
    // sits inside row "b"'s band. It must not be handed to "b".
    const rows = [row("a", 0, { collapsed: true, panelIds: ["p1"] }), row("b", 1)];
    const panels = [panel("p1", 1), panel("p2", 2)];
    expect(panelsInRow(rows, panels, rows[1]).map((p) => p.id)).toEqual(["p2"]);
  });
});

describe("collapsing", () => {
  it("records what it folded away and closes the gap it left", () => {
    const next = collapseRow(twoRows(), "a");
    expect(next.rows[0]).toMatchObject({ collapsed: true, panelIds: ["p1"] });
    expect(hiddenPanelIds(next.rows)).toEqual(new Set(["p1"]));
    // Row "a" spanned y=1..5, so everything below moves up by 4.
    expect(next.rows[1].y).toBe(1);
    expect(next.panels.find((p) => p.id === "p2")!.y).toBe(2);
  });

  it("leaves the folded panels' own positions alone", () => {
    const next = collapseRow(twoRows(), "a");
    expect(next.panels.find((p) => p.id === "p1")).toMatchObject({ y: 1, h: 4 });
  });

  it("does nothing to a row with no panels under it", () => {
    const state = { rows: [row("a", 0), row("b", 1)], panels: [] as Panel[] };
    const next = collapseRow(state, "a");
    expect(next.rows[0].panelIds).toEqual([]);
    expect(next.rows[1].y).toBe(1);
  });
});

describe("expanding", () => {
  it("round-trips a collapse back to where it started", () => {
    const before = twoRows();
    const after = expandRow(collapseRow(before, "a"), "a");
    expect(after.rows).toEqual(before.rows);
    expect(after.panels).toEqual(before.panels);
  });

  it("brings the panels back under the header even after it moved", () => {
    const state = { rows: [row("a", 2)], panels: [panel("top", 0, 2), panel("p1", 3)] };
    const collapsed = collapseRow(state, "a");
    // Drag the collapsed header down, the way a folded row gets reordered.
    const moved = { ...collapsed, rows: [{ ...collapsed.rows[0], y: 6 }] };
    const after = expandRow(moved, "a");
    expect(after.panels.find((p) => p.id === "p1")!.y).toBe(7);
    expect(after.panels.find((p) => p.id === "top")!.y).toBe(0);
  });

  it("survives a panel that was deleted while the row held it", () => {
    const collapsed = collapseRow(twoRows(), "a");
    const withoutP1 = { ...collapsed, panels: collapsed.panels.filter((p) => p.id !== "p1") };
    const after = expandRow(withoutP1, "a");
    expect(after.rows[0]).toMatchObject({ collapsed: false, panelIds: [] });
    expect(after.panels.map((p) => p.id)).toEqual(["p2"]);
  });
});

describe("deleting a row", () => {
  it("keeps its panels, unfolding them first if it was collapsed", () => {
    const after = removeRow(collapseRow(twoRows(), "a"), "a");
    expect(after.rows.map((r) => r.id)).toEqual(["b"]);
    expect(after.panels.map((p) => p.id).sort()).toEqual(["p1", "p2"]);
    expect(hiddenPanelIds(after.rows).size).toBe(0);
  });
});

describe("adding a panel to a specific row", () => {
  it("lands at the end of that row's band and pushes what's below it down", () => {
    const after = insertPanelInRow(twoRows(), "a", panel("new", 0));
    // Row "a" held p1 at y=1..5, so the new panel starts at 5...
    expect(after.panels.find((p) => p.id === "new")).toMatchObject({ x: 0, y: 5 });
    // ...and row "b" plus its panel move down by the 4 rows it takes.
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
    expect(after.rows.at(-1)).toMatchObject({ title: "New row", y: 10 });
  });

  it("counts a collapsed row's header, not the panels it's hiding", () => {
    const after = appendRow(collapseRow(twoRows(), "a"), "New row");
    // "a" at y=0, "b" pulled up to y=1, "p2" now occupying y=2..6.
    expect(after.rows.at(-1)!.y).toBe(6);
  });
});
