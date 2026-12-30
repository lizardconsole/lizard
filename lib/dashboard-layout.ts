export const DASHBOARD_GRID_COLUMNS = 12;
export const MIN_PANEL_HEIGHT = 2;
export const MAX_PANEL_HEIGHT = 200;

export interface PanelSize {
  w: number;
  h: number;
}

export interface PanelPosition extends PanelSize {
  x: number;
  y: number;
}

interface GridRow {
  y: number;
}

export interface GridContent {
  rows: GridRow[];
  panels: PanelPosition[];
}

export function nextPanelPosition({ rows, panels }: GridContent): PanelPosition {
  const panelBottom = panels.reduce((m, p) => Math.max(m, p.y + p.h), 0);
  const rowBottom = rows.reduce((m, r) => Math.max(m, r.y + 1), 0);
  return { x: 0, y: Math.max(panelBottom, rowBottom), w: 6, h: 8 };
}

function overlaps(a: PanelPosition, b: PanelPosition): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function placePanel({ rows, panels }: GridContent, size: PanelSize): PanelPosition {
  const y = panels.reduce((m, p) => Math.max(m, p.y), 0);
  const x = panels.filter((p) => p.y === y).reduce((m, p) => Math.max(m, p.x + p.w), 0);
  const beside = { x, y, ...size };
  const fits = x + size.w <= DASHBOARD_GRID_COLUMNS && !rows.some((r) => r.y >= y) && !panels.some((p) => overlaps(p, beside));
  if (fits) return beside;
  return { x: 0, y: nextPanelPosition({ rows, panels }).y, ...size };
}

export function clampPanelSize({ w, h }: PanelSize): PanelSize {
  return {
    w: Math.min(DASHBOARD_GRID_COLUMNS, Math.max(1, Math.round(w))),
    h: Math.min(MAX_PANEL_HEIGHT, Math.max(MIN_PANEL_HEIGHT, Math.round(h))),
  };
}

export function packPanels(sizes: PanelSize[]): PanelPosition[] {
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  return sizes.map(({ w, h }) => {
    if (x > 0 && x + w > DASHBOARD_GRID_COLUMNS) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    const pos = { x, y, w, h };
    x += w;
    rowHeight = Math.max(rowHeight, h);
    return pos;
  });
}
