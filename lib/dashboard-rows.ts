// Dashboard rows: the pure transforms behind the grid's collapsible section
// headers. Kept out of grid-view.tsx because collapsing is the one part of
// this feature with real arithmetic in it — a row folds its panels away and
// closes the gap they leave, and expanding has to put both back — and that
// arithmetic is worth reading and testing on its own.
//
// See DashboardRow for the membership model these operate on.
import type { DashboardRow, Panel } from "@/lib/types";

/**
 * Rows and panels share one react-grid-layout layout, so their ids share a
 * namespace. Panel ids are uuids (or "draft-<uuid>"), never prefixed, so this
 * marker is enough to tell a header item from a panel item on the way back
 * out of onLayoutChange.
 */
const ROW_LAYOUT_PREFIX = "row:";

export function rowLayoutId(rowId: string): string {
  return `${ROW_LAYOUT_PREFIX}${rowId}`;
}

function newRow(title: string, y: number): DashboardRow {
  return { id: crypto.randomUUID(), title, y, collapsed: false, panelIds: [] };
}

/** Panels every collapsed row is currently holding — the ones not to render. */
export function hiddenPanelIds(rows: DashboardRow[]): Set<string> {
  const hidden = new Set<string>();
  for (const r of rows) {
    if (!r.collapsed) continue;
    for (const id of r.panelIds) hidden.add(id);
  }
  return hidden;
}

/** Where a row's band ends: the next row down, or the bottom of the grid. */
function bandEnd(rows: DashboardRow[], row: DashboardRow): number {
  let end = Infinity;
  for (const r of rows) {
    if (r.y > row.y && r.y < end) end = r.y;
  }
  return end;
}

/**
 * The visible panels sitting in a row's band.
 *
 * Visible only, deliberately: a collapsed row's panels keep the y they had
 * when they were folded away, which no longer describes where anything is,
 * so letting them answer a positional question would hand them to whichever
 * row happens to span that y now.
 */
export function panelsInRow(rows: DashboardRow[], panels: Panel[], row: DashboardRow): Panel[] {
  const hidden = hiddenPanelIds(rows);
  const end = bandEnd(rows, row);
  return panels.filter((p) => !hidden.has(p.id) && p.y >= row.y && p.y < end);
}

interface GridState {
  rows: DashboardRow[];
  panels: Panel[];
}

/**
 * Moves everything strictly below `y` by `delta` grid units.
 *
 * Vertical compaction would close a gap left above on its own, but it only
 * ever pulls up — reopening the space an expanding row needs is ours to do,
 * so both directions are done here rather than half by us and half by the
 * grid.
 */
function shiftBelow(state: GridState, y: number, delta: number, exempt: Set<string>): GridState {
  if (delta === 0) return state;
  const move = (v: number) => Math.max(y + 1, v + delta);
  return {
    rows: state.rows.map((r) => (r.y > y ? { ...r, y: move(r.y) } : r)),
    panels: state.panels.map((p) => (p.y > y && !exempt.has(p.id) ? { ...p, y: move(p.y) } : p)),
  };
}

/**
 * Folds a row's panels away and closes the gap.
 *
 * Membership is computed here, once, and recorded on the row: it's the last
 * moment the band's y coordinates still mean anything.
 */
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

/**
 * Puts a collapsed row's panels back under its header, in the arrangement
 * they had, and reopens the space for them.
 */
export function expandRow(state: GridState, rowId: string): GridState {
  const row = state.rows.find((r) => r.id === rowId);
  if (!row || !row.collapsed) return state;
  const memberIds = new Set(row.panelIds);
  const members = state.panels.filter((p) => memberIds.has(p.id));
  const top = members.reduce((m, p) => Math.min(m, p.y), Infinity);
  const span = members.reduce((m, p) => Math.max(m, p.y - top + p.h), 0);
  const expanded: GridState = {
    rows: state.rows.map((r) => (r.id === rowId ? { ...r, collapsed: false, panelIds: [] } : r)),
    // Panels a row was holding that have since been deleted just drop out of
    // `members`; nothing here needs them to still exist.
    panels: state.panels.map((p) => (memberIds.has(p.id) ? { ...p, y: row.y + 1 + (p.y - top) } : p)),
  };
  return shiftBelow(expanded, row.y, span, memberIds);
}

/**
 * Adds a panel to the end of a specific row, pushing what's below it down.
 *
 * The toolbar's Add panel appends to the bottom of the grid, which — since a
 * row claims everything under it — always means the last row. This is how a
 * panel gets into any *other* one without being dragged there afterwards.
 */
export function insertPanelInRow(state: GridState, rowId: string, panel: Panel): GridState {
  const row = state.rows.find((r) => r.id === rowId);
  if (!row) return { ...state, panels: [...state.panels, panel] };
  const members = panelsInRow(state.rows, state.panels, row);
  const y = members.reduce((m, p) => Math.max(m, p.y + p.h), row.y + 1);
  const shifted = shiftBelow(state, y - 1, panel.h, new Set());
  return { rows: shifted.rows, panels: [...shifted.panels, { ...panel, x: 0, y }] };
}

/**
 * Deletes the header only. Its panels stay exactly where they are and fall to
 * whichever row now spans them — deleting a section shouldn't be a way to
 * lose the work inside it.
 */
export function removeRow(state: GridState, rowId: string): GridState {
  const row = state.rows.find((r) => r.id === rowId);
  if (!row) return state;
  const restored = row.collapsed ? expandRow(state, rowId) : state;
  return { rows: restored.rows.filter((r) => r.id !== rowId), panels: restored.panels };
}

/** A new row goes below everything, where there's room for panels under it. */
export function appendRow(state: GridState, title: string): GridState {
  const hidden = hiddenPanelIds(state.rows);
  const bottom = Math.max(
    0,
    ...state.rows.map((r) => r.y + 1),
    ...state.panels.filter((p) => !hidden.has(p.id)).map((p) => p.y + p.h),
  );
  return { ...state, rows: [...state.rows, newRow(title, bottom)] };
}

/**
 * Rewrites the panel ids a collapsed row is holding after a save turns draft
 * ids into real ones — otherwise the saved row would point at "draft-…" ids
 * that no longer name anything, and expanding it would come up empty.
 */
export function remapRowPanelIds(rows: DashboardRow[], idMap: Map<string, string>): DashboardRow[] {
  if (idMap.size === 0) return rows;
  return rows.map((r) => ({ ...r, panelIds: r.panelIds.map((id) => idMap.get(id) ?? id) }));
}
