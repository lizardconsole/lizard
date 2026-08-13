// Row-limit/streaming tunables for table export (CSV/JSON). See
// app/api/data/crud.ts's runExport and lib/metadata/store.ts's export_jobs
// functions for how these are actually used.
import { env } from "./env";

// Both a per-export cap and the direct-vs-queued threshold: an export at or
// under this many rows runs synchronously in the request; anything estimated
// above it becomes a background job. One number for both roles rather than
// two, so "why did this one become a job" always has the same answer.
export const EXPORT_ROW_LIMIT = env.int("LIZARD_EXPORT_ROW_LIMIT", 100_000);

// Rows fetched per LIMIT/OFFSET page while streaming an export — bounds peak
// memory to one chunk regardless of total export size (there's no
// server-side DB cursor in the pg/mysql pool clients today, so bounded
// pagination is the practical way to stream without a driver-level rewrite).
export const EXPORT_CHUNK_SIZE = env.int("LIZARD_EXPORT_CHUNK_SIZE", 5_000);

// A finished job's file is deleted right after a successful download, but a
// job nobody comes back for (dialog closed mid-poll, tab closed) needs a
// backstop — pruned opportunistically on each new job insert, same as
// dashboard_versions' cap-on-insert, no cron.
export const EXPORT_JOB_TTL_MINUTES = env.int("LIZARD_EXPORT_JOB_TTL_MINUTES", 30);

// A job stuck in queued/running past this long survived a crash mid-export —
// reaped the same way, including its (partial) file.
export const EXPORT_JOB_STALE_MINUTES = env.int("LIZARD_EXPORT_JOB_STALE_MINUTES", 60);
