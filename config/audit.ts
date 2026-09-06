// Audit-log retention — tiered because reads (query/query_cached/federated_query)
// are high-volume machine telemetry, while writes (create/update/delete/import)
// and anything that errored are the compliance-sense audit trail and get a much
// longer window. Entries store the full SQL text, so the read window also
// bounds how long that copy of potentially sensitive data survives.
import { env } from "./env";

export const AUDIT_READ_RETENTION_DAYS = env.int("LIZARD_AUDIT_READ_RETENTION_DAYS", 30);
export const AUDIT_WRITE_RETENTION_DAYS = env.int("LIZARD_AUDIT_WRITE_RETENTION_DAYS", 365);

// Hard ceiling on total rows, on top of the windows above — a traffic spike
// inside the window still needs a backstop. 0 disables it.
export const AUDIT_MAX_ROWS = env.int("LIZARD_AUDIT_MAX_ROWS", 1_000_000);

// Pruning runs from logAudit every this many inserts, plus once at startup. 0
// disables pruning entirely.
export const AUDIT_PRUNE_EVERY_N_WRITES = env.int("LIZARD_AUDIT_PRUNE_EVERY_N_WRITES", 500);

// Audit rows are buffered and flushed in one transaction at a time — node:sqlite
// is synchronous, so batching avoids paying a full fsync per row. Set to 1 for
// immediate write-through if losing a buffered entry on an unclean exit isn't
// acceptable.
export const AUDIT_BATCH_SIZE = env.int("LIZARD_AUDIT_BATCH_SIZE", 50, { min: 1 });

// How long a buffered entry may wait before being written — reads of the log
// flush first regardless, so this only bounds what a hard crash can lose.
export const AUDIT_FLUSH_MS = env.int("LIZARD_AUDIT_FLUSH_MS", 1000, { min: 1 });

// Fraction of the table a prune must free before triggering VACUUM — SQLite
// reuses freed pages on its own otherwise, so this only fires after a large
// drop (first run, or tightening the policy).
export const AUDIT_VACUUM_THRESHOLD = env.number("LIZARD_AUDIT_VACUUM_THRESHOLD", 0.2, { min: 0, max: 1 });
