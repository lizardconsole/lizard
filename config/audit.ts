// Audit-log retention. The log grows with *usage*, not with data size: every
// query writes a row, and a dashboard with `refreshSeconds` set keeps writing
// them with nobody watching — ten panels refreshing every 30s is ~28,800
// rows/day (~18MB) from a single browser tab left open. Unbounded, that is a
// few hundred MB a month inside the same SQLite file that holds every
// connection, override and dashboard.
//
// Retention is tiered because the log holds two different things:
//
//  - Reads (`query`, `query_cached`, `federated_query`) are machine-driven
//    telemetry — thousands a day, valuable briefly.
//  - Writes (`create`, `update`, `delete`, `import`) are the audit trail in the
//    compliance sense — who changed what — and are human-driven, so a year of
//    them is on the order of 100MB.
//
// One window would either discard the second to control the volume the first
// causes, or keep the first far too long. Anything carrying an `error` is kept
// on the write schedule whatever its action: a failure is the interesting case.
//
// Retention is also a security control, not just disk hygiene. Entries store
// the full SQL text, which routinely embeds literal values (`WHERE email =
// '...'`), so the log is a copy of sensitive data living outside the database
// it came from — the read window bounds how long that copy survives.
import { env } from "./env";

/** Days to keep read entries. 0 keeps them until the row cap evicts them. */
export const AUDIT_READ_RETENTION_DAYS = env.int("LIZARD_AUDIT_READ_RETENTION_DAYS", 30);

/** Days to keep writes and anything that errored. 0 disables pruning by age. */
export const AUDIT_WRITE_RETENTION_DAYS = env.int("LIZARD_AUDIT_WRITE_RETENTION_DAYS", 365);

// A hard ceiling on total rows, applied on top of the windows above — age alone
// doesn't bound disk, since a traffic spike inside the window still blows it
// up. The stricter rule wins, the way log rotation normally works. Enforced
// against the AUTOINCREMENT id, which is monotonic with time and already
// covered by the primary key, so it needs no extra index. 0 disables the cap.
export const AUDIT_MAX_ROWS = env.int("LIZARD_AUDIT_MAX_ROWS", 1_000_000);

// Pruning runs from logAudit every this many inserts, plus once at startup — no
// scheduler, and it behaves the same under any deployment model. Each
// incremental run clears only what accrued since the last, so with the
// created_at index it stays sub-millisecond; the one costly run is the first
// against an already-large table, and that one lands at startup. 0 disables
// pruning entirely.
export const AUDIT_PRUNE_EVERY_N_WRITES = env.int("LIZARD_AUDIT_PRUNE_EVERY_N_WRITES", 500);

// Audit rows are buffered in memory and written one transaction at a time.
// node:sqlite is *synchronous*, so every autocommit insert blocks the event
// loop for the whole request — measured at 40.4µs each, versus 3.3µs when
// batched 50 to a transaction (the cost is the per-commit fsync, not the
// insert). At a few thousand users that difference is the gap between audit
// logging being free and it being the slowest thing in a write path.
//
// The trade-off is durability: entries sitting in the buffer are lost if the
// process is killed uncleanly. It's bounded by the flush interval below, and
// graceful shutdowns flush (see registerAuditFlushHooks) — but a deployment
// that cannot tolerate losing even a second of audit entries should set
// LIZARD_AUDIT_BATCH_SIZE=1 to write through immediately.
//
// Batching also makes `synchronous=NORMAL` unnecessary: at 2.7µs it's barely
// faster than batched FULL, so there's no reason to weaken the durability of
// every other table in the metadata store to buy it.
export const AUDIT_BATCH_SIZE = env.int("LIZARD_AUDIT_BATCH_SIZE", 50, { min: 1 });

// How long a buffered entry may wait before being written. Reads of the log
// flush first regardless, so this never makes the audit tab look stale — it
// only bounds what a hard crash can lose.
export const AUDIT_FLUSH_MS = env.int("LIZARD_AUDIT_FLUSH_MS", 1000, { min: 1 });

// SQLite reuses pages freed by a DELETE, so the file settles at roughly the
// size of the retention window by itself and VACUUM is usually pointless churn
// (it rewrites the whole file under an exclusive lock). It only pays after a
// prune that frees a large fraction of the table — the first run, or right
// after someone tightens the policy — so it's gated on exactly that.
export const AUDIT_VACUUM_THRESHOLD = 0.2;
