// Default page size for list views across the app (dashboards today, any
// future paginated list next) — one shared knob rather than one per list, so
// tuning "how much loads per page" doesn't mean hunting through every list's
// own config.
//
// 42 is a multiple of both 2 and 3 — the dashboards grid's sm/xl column
// counts — so the last row lands full at either breakpoint instead of
// leaving one orphaned card, while still being small enough to load fast.
import { env } from "./env";

export const DEFAULT_PAGE_SIZE = env.int("LIZARD_DEFAULT_PAGE_SIZE", 42);

// Ceiling on what a client may request via `?limit=`, independent of the
// default above — without it, a caller could ask for `?limit=999999` and
// force an endpoint's LIMIT clause to return its entire table in one
// response. Same value connections' MAX_CONNECTION_PAGE already used.
export const PAGE_MAX_SIZE = env.int("LIZARD_PAGE_MAX_SIZE", 100);
