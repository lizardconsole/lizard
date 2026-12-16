import { env } from "./env";

export const HISTORY_MAX_REVISIONS_PER_ROW = env.int("LIZARD_HISTORY_REVISIONS", 10, { min: 0 });
export const HISTORY_FLUSH_MS = env.int("LIZARD_HISTORY_FLUSH_MS", 1000, { min: 1 });
export const HISTORY_BATCH_SIZE = env.int("LIZARD_HISTORY_BATCH_SIZE", 500, { min: 1 });
