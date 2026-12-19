import { env } from "./env";

export const AUDIT_READ_RETENTION_DAYS = env.int("LIZARD_AUDIT_READ_RETENTION_DAYS", 30);
export const AUDIT_WRITE_RETENTION_DAYS = env.int("LIZARD_AUDIT_WRITE_RETENTION_DAYS", 365);

export const AUDIT_MAX_ROWS = env.int("LIZARD_AUDIT_MAX_ROWS", 1_000_000);

export const AUDIT_PRUNE_EVERY_N_WRITES = env.int("LIZARD_AUDIT_PRUNE_EVERY_N_WRITES", 500);

export const AUDIT_BATCH_SIZE = env.int("LIZARD_AUDIT_BATCH_SIZE", 50, { min: 1 });

export const AUDIT_FLUSH_INTERVAL = env.int("LIZARD_AUDIT_FLUSH_INTERVAL", 1000, { min: 1 });

export const AUDIT_VACUUM_THRESHOLD = env.number("LIZARD_AUDIT_VACUUM_THRESHOLD", 0.2, { min: 0, max: 1 });
