// Row-limit/streaming tunables for table export (CSV/JSON).
import { env } from "./env";

// Also the direct-vs-queued threshold: at or under this many rows an export
// runs synchronously; above it, it becomes a background job.
export const EXPORT_ROW_LIMIT = env.int("LIZARD_EXPORT_ROW_LIMIT", 100_000);

// Rows fetched per LIMIT/OFFSET page while streaming, bounding peak memory.
export const EXPORT_CHUNK_SIZE = env.int("LIZARD_EXPORT_CHUNK_SIZE", 5_000);

// TTL for a finished job's file nobody downloaded, pruned on each new job insert.
export const EXPORT_JOB_TTL_MINUTES = env.int("LIZARD_EXPORT_JOB_TTL_MINUTES", 30);

// A job stuck queued/running past this long is reaped as crashed.
export const EXPORT_JOB_STALE_MINUTES = env.int("LIZARD_EXPORT_JOB_STALE_MINUTES", 60);
