export const DASHBOARD_GRID_COLUMNS = 12;
export const MAX_PANEL_HEIGHT = 200;

export interface PanelSize {
  w: number;
  h: number;
}

export interface PanelPosition extends PanelSize {
  x: number;
  y: number;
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
