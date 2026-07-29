import type { Migration } from "./runner";

// Indexes for the audit tab's filters. The log is browsed newest-first with a
// small LIMIT, so an unfiltered page just walks the primary key backwards and
// stops — but a *filtered* page has to keep walking until it finds enough
// matches, which for a selective filter means scanning the whole log.
//
//  - actor: "what did this person do" is the query an audit log exists to
//    answer, and the column holds the user's id, so the filter is an exact
//    match this index serves directly. Paired with the row id so the
//    ORDER BY id DESC is satisfied from the index rather than re-sorted.
//  - error: a partial index, so it covers only the handful of failed entries
//    instead of every row — the "errors only" filter is the most selective one
//    offered, and therefore the one that would otherwise scan furthest.
//
// `action` needs none: it has a handful of distinct values, so an index on it
// isn't selective, and the existing (created_at, action) index already covers
// the retention queries that do filter on it.
export const migration: Migration = {
  id: "0015_audit_filter_indexes",
  up: () => [
    `CREATE INDEX IF NOT EXISTS idx_audit_log_actor ON audit_log (actor, id)`,
    `CREATE INDEX IF NOT EXISTS idx_audit_log_error ON audit_log (id) WHERE error IS NOT NULL`,
  ],
};
