import { env } from "./env";

export const DEFAULT_PAGE_SIZE = env.int("LIZARD_DEFAULT_PAGE_SIZE", 48);
export const PAGE_MAX_SIZE = env.int("LIZARD_PAGE_MAX_SIZE", 100);
export function pageLimit(n: number | undefined): number {
  if (!n) return DEFAULT_PAGE_SIZE;
  return Math.min(PAGE_MAX_SIZE, Math.max(1, Math.trunc(n)));
}

export const TAG_FILTER_MAX_TAGS = env.int("LIZARD_TAG_FILTER_MAX_TAGS", 20);
