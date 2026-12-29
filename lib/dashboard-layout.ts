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
