import type { DashboardRow, Panel } from "@/lib/types";

const ROW_LAYOUT_PREFIX = "row:";

export function rowLayoutId(rowId: string): string {
  return `${ROW_LAYOUT_PREFIX}${rowId}`;
}

function newRow(title: string, y: number): DashboardRow {
  return { id: crypto.randomUUID(), title, y, collapsed: false, panelIds: [] };
}

export function hiddenPanelIds(rows: DashboardRow[]): Set<string> {
  const hidden = new Set<string>();
  for (const r of rows) {
    if (!r.collapsed) continue;
    for (const id of r.panelIds) hidden.add(id);
  }
  return hidden;
}

export function rowsWithPanels(rows: DashboardRow[], panelIds: ReadonlySet<string>): DashboardRow[] {
  return rows.map((r) =>
    r.panelIds.every((id) => panelIds.has(id)) ? r : { ...r, panelIds: r.panelIds.filter((id) => panelIds.has(id)) },
  );
}

function bandEnd(rows: DashboardRow[], row: DashboardRow): number {
  let end = Infinity;
  for (const r of rows) {
    if (r.y > row.y && r.y < end) end = r.y;
  }
  return end;
}

export function panelsInRow(rows: DashboardRow[], panels: Panel[], row: DashboardRow): Panel[] {
  const hidden = hiddenPanelIds(rows);
  const end = bandEnd(rows, row);
  return panels.filter((p) => !hidden.has(p.id) && p.y >= row.y && p.y < end);
}

interface GridState {
  rows: DashboardRow[];
  panels: Panel[];
}

function shiftBelow(state: GridState, y: number, delta: number, exempt: Set<string>): GridState {
  if (delta === 0) return state;
  const move = (v: number) => Math.max(y + 1, v + delta);
  return {
    rows: state.rows.map((r) => (r.y > y ? { ...r, y: move(r.y) } : r)),
    panels: state.panels.map((p) => (p.y > y && !exempt.has(p.id) ? { ...p, y: move(p.y) } : p)),
  };
}

export function collapseRow(state: GridState, rowId: string): GridState {
  const row = state.rows.find((r) => r.id === rowId);
  if (!row || row.collapsed) return state;
  const members = panelsInRow(state.rows, state.panels, row);
  const memberIds = new Set(members.map((p) => p.id));
  const span = members.reduce((m, p) => Math.max(m, p.y + p.h), row.y + 1) - (row.y + 1);
  const collapsed: GridState = {
    rows: state.rows.map((r) => (r.id === rowId ? { ...r, collapsed: true, panelIds: [...memberIds] } : r)),
    panels: state.panels,
  };
  return shiftBelow(collapsed, row.y, -span, memberIds);
}

export function expandRow(state: GridState, rowId: string): GridState {
  const row = state.rows.find((r) => r.id === rowId);
  if (!row || !row.collapsed) return state;
  const memberIds = new Set(row.panelIds);
  const members = state.panels.filter((p) => memberIds.has(p.id));
  const top = members.reduce((m, p) => Math.min(m, p.y), Infinity);
  const span = members.reduce((m, p) => Math.max(m, p.y - top + p.h), 0);
  const expanded: GridState = {
    rows: state.rows.map((r) => (r.id === rowId ? { ...r, collapsed: false, panelIds: [] } : r)),
    panels: state.panels.map((p) => (memberIds.has(p.id) ? { ...p, y: row.y + 1 + (p.y - top) } : p)),
  };
  return shiftBelow(expanded, row.y, span, memberIds);
}

export function insertPanelInRow(state: GridState, rowId: string, panel: Panel): GridState {
  const row = state.rows.find((r) => r.id === rowId);
  if (!row) return { ...state, panels: [...state.panels, panel] };
  const members = panelsInRow(state.rows, state.panels, row);
  const y = members.reduce((m, p) => Math.max(m, p.y + p.h), row.y + 1);
  const shifted = shiftBelow(state, y - 1, panel.h, new Set());
  return { rows: shifted.rows, panels: [...shifted.panels, { ...panel, x: 0, y }] };
}

export function removeRow(state: GridState, rowId: string): GridState {
  const row = state.rows.find((r) => r.id === rowId);
  if (!row) return state;
  const restored = row.collapsed ? expandRow(state, rowId) : state;
  return { rows: restored.rows.filter((r) => r.id !== rowId), panels: restored.panels };
}

export function appendRow(state: GridState, title: string): GridState {
  const hidden = hiddenPanelIds(state.rows);
  const bottom = Math.max(0, ...state.rows.map((r) => r.y + 1), ...state.panels.filter((p) => !hidden.has(p.id)).map((p) => p.y + p.h));
  return { ...state, rows: [...state.rows, newRow(title, bottom)] };
}
