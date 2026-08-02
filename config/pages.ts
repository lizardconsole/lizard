// Layout defaults for pages (dashboards) and their blocks.

// A block added by "Add panel" — half the 12-column grid, a readable height.
export const DEFAULT_BLOCK_WIDTH = 6;
export const DEFAULT_BLOCK_HEIGHT = 8;

// A block created by saving a result from Explore. Full width and taller,
// because a page made from one query exists to show that one result — the
// half-width default would leave it in a corner of an empty grid.
export const DEFAULT_PAGE_BLOCK_WIDTH = 12;
export const DEFAULT_PAGE_BLOCK_HEIGHT = 12;

// Page-library list size, matching the connections registry's convention.
export const DEFAULT_PAGE_LIST_LIMIT = 20;
export const MAX_PAGE_LIST_LIMIT = 100;
