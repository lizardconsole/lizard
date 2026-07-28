import type { Migration } from "./runner";

// The audit log had no index beyond its primary key, so retention pruning
// (`DELETE FROM audit_log WHERE created_at < ?`, see pruneAudit in
// lib/metadata/store.ts) had to scan the whole table — measured at 195ms
// against 500k rows versus 0.1ms with this index. That cost lands inside a
// request, because pruning is triggered opportunistically from logAudit.
//
// `action` is part of the index because retention is tiered: reads and writes
// have separate windows, so each prune filters on action as well as time.
export const migration: Migration = {
  id: "0014_audit_retention",
  up: () => [`CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON audit_log (created_at, action)`],
};
