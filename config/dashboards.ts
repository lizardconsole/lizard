// Layout and listing defaults for dashboards and their panels.
import { env } from "./env";

export const DEFAULT_PANEL_WIDTH = env.int("LIZARD_DEFAULT_PANEL_WIDTH", 6);
export const DEFAULT_PANEL_HEIGHT = env.int("LIZARD_DEFAULT_PANEL_HEIGHT", 8);

// A panel created by saving a result from Explore is full-width — a dashboard
// made from one query shouldn't leave it in the corner of an empty grid.
export const SAVED_RESULT_PANEL_WIDTH = env.int("LIZARD_SAVED_RESULT_PANEL_WIDTH", 12);
export const SAVED_RESULT_PANEL_HEIGHT = env.int("LIZARD_SAVED_RESULT_PANEL_HEIGHT", 12);

export const MAX_PINNED_DASHBOARDS = env.int("LIZARD_MAX_PINNED_DASHBOARDS", 5);
