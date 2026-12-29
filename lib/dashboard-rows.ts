import type { DashboardRow, Panel, PanelLayoutItem } from "@/lib/types";

const ROW_LAYOUT_PREFIX = "row:";

export function rowLayoutId(rowId: string): string {
  return `${ROW_LAYOUT_PREFIX}${rowId}`;
}

function newRow(title: string, y: number): DashboardRow {
  return { id: crypto.randomUUID(), title, y };
}

function bandEnd(rows: DashboardRow[], row: DashboardRow): number {
  let end = Infinity;
  for (const r of rows) {
    if (r.y > row.y && r.y < end) end = r.y;
  }
  return end;
}

export function panelsInRow<T extends PanelLayoutItem>(rows: DashboardRow[], panels: T[], row: DashboardRow): T[] {
  const end = bandEnd(rows, row);
  return panels.filter((p) => p.y >= row.y && p.y < end);
}

export function hiddenPanelIds(rows: DashboardRow[], panels: PanelLayoutItem[], isCollapsed: (row: DashboardRow) => boolean): Set<string> {
  const hidden = new Set<string>();
  for (const row of rows) {
    if (!isCollapsed(row)) continue;
    for (const p of panelsInRow(rows, panels, row)) hidden.add(p.id);
  }
  return hidden;
}

export interface GridState {
  rows: DashboardRow[];
  panels: Panel[];
}

function shiftBelow(state: GridState, y: number, delta: number): GridState {
  const move = (v: number) => (v > y ? v + delta : v);
  return {
    rows: state.rows.map((r) => ({ ...r, y: move(r.y) })),
    panels: state.panels.map((p) => ({ ...p, y: move(p.y) })),
  };
}

export function insertPanelInRow(state: GridState, rowId: string, panel: Panel): GridState {
  const row = state.rows.find((r) => r.id === rowId);
  if (!row) return { ...state, panels: [...state.panels, panel] };
  const members = panelsInRow(state.rows, state.panels, row);
  const y = members.reduce((m, p) => Math.max(m, p.y + p.h), row.y + 1);
  const shifted = shiftBelow(state, y - 1, panel.h);
  return { rows: shifted.rows, panels: [...shifted.panels, { ...panel, x: 0, y }] };
}

export function removeRow(state: GridState, rowId: string, withPanels: boolean): GridState {
  const row = state.rows.find((r) => r.id === rowId);
  if (!row) return state;
  const removed = withPanels ? new Set(panelsInRow(state.rows, state.panels, row).map((p) => p.id)) : new Set<string>();
  return { rows: state.rows.filter((r) => r.id !== rowId), panels: state.panels.filter((p) => !removed.has(p.id)) };
}

export function restoreRow(state: GridState, row: DashboardRow, removed: Panel[]): GridState {
  if (state.rows.some((r) => r.id === row.id)) return state;
  const bottom = removed.reduce((m, p) => Math.max(m, p.y + p.h), row.y + 1);
  const shifted = shiftBelow(state, row.y - 1, bottom - row.y);
  return {
    rows: [...shifted.rows, row].toSorted((a, b) => a.y - b.y),
    panels: [...shifted.panels, ...removed].toSorted((a, b) => a.y - b.y || a.x - b.x),
  };
}

export function appendRow(state: GridState, title: string): GridState {
  const bottom = Math.max(0, ...state.rows.map((r) => r.y + 1), ...state.panels.map((p) => p.y + p.h));
  return { ...state, rows: [...state.rows, newRow(title, bottom)] };
}
