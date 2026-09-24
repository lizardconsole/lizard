import { env } from "./env";

export const HISTORY_MAX_REVISIONS_PER_ROW = env.int("LIZARD_HISTORY_REVISIONS", 10, { min: 0 });
