// Layout and listing defaults for dashboards and their panels.

// A panel added by "Add panel" — half the 12-column grid, a readable height.
export const DEFAULT_PANEL_WIDTH = 6;
export const DEFAULT_PANEL_HEIGHT = 8;

// A panel created by saving a result from Explore. Full width and taller,
// because a dashboard made from one query exists to show that one result —
// the half-width default would leave it in a corner of an empty grid.
export const SAVED_RESULT_PANEL_WIDTH = 12;
export const SAVED_RESULT_PANEL_HEIGHT = 12;

// Dashboard-library list size, matching the connections registry's convention.
// Pinned dashboards shown under the sidebar's nav item — capped so pins can't
// crowd out the schema/table browser below. In config because the
// authenticated layout seeds this exact page during its server render.
export const MAX_PINNED_DASHBOARDS = 5;

export const DEFAULT_DASHBOARD_LIST_LIMIT = 20;
export const MAX_DASHBOARD_LIST_LIMIT = 100;
