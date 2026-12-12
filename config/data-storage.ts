import { env } from "./env";

export const DATA_ROOT = env.url("LIZARD_DATA_ROOT");

export const STORAGE_LIST_LIMIT = env.int("LIZARD_STORAGE_LIST_LIMIT", 50, { min: 1, max: 1000 });

export const STORAGE_TIMEOUT_MS = env.int("LIZARD_STORAGE_TIMEOUT_MS", 120_000, { min: 1_000, max: 3_600_000 });
