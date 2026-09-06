// Default page size for list views across the app, and the ceiling a client
// may request via `?limit=`.
import { env } from "./env";

export const DEFAULT_PAGE_SIZE = env.int("LIZARD_DEFAULT_PAGE_SIZE", 42);
export const PAGE_MAX_SIZE = env.int("LIZARD_PAGE_MAX_SIZE", 100);
