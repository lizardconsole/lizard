// Turns a list of panel sizes into non-overlapping grid positions — the
// AI dashboard-plan flow's server-side counterpart to the model proposing
// w/h only (see app/api/ai/index.ts's planDashboard and DASHBOARD_RULES).
// Same top-to-bottom auto-place idea grid-view.tsx's nextDraftPos already
// uses for one panel, generalized to pack a whole list at once.
const GRID_COLS = 12;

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
    if (x > 0 && x + w > GRID_COLS) {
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
