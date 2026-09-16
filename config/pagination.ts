import { env } from "./env";

export const DEFAULT_PAGE_SIZE = env.int("LIZARD_DEFAULT_PAGE_SIZE", 48);
export const PAGE_MAX_SIZE = env.int("LIZARD_PAGE_MAX_SIZE", 100);
export const TAG_FILTER_MAX = env.int("LIZARD_TAG_FILTER_MAX", 20);
