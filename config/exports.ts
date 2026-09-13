import { env } from "./env";

export const EXPORT_ROW_LIMIT = env.int("LIZARD_EXPORT_ROW_LIMIT", 100_000);

export const EXPORT_CHUNK_SIZE = env.int("LIZARD_EXPORT_CHUNK_SIZE", 5_000);

export const EXPORT_JOB_TTL_MINUTES = env.int("LIZARD_EXPORT_JOB_TTL_MINUTES", 30);

export const EXPORT_JOB_STALE_MINUTES = env.int("LIZARD_EXPORT_JOB_STALE_MINUTES", 60);
