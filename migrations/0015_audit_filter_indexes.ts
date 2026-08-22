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
//  - action: not selective for the high-volume values (query/query_cached
//    dominate most logs), but it's a full scan otherwise for a bare "Any
//    action" filter with nothing else narrowing it, and it's still a clear
//    win for the rare ones (team_created, user_role_changed, ...). Worth it
//    once the table is expected to run into the hundreds of thousands of
//    rows, even though a low-cardinality column wouldn't normally earn one.
export const migration: Migration = {
  id: "0015_audit_filter_indexes",
  up: () => [
    `CREATE INDEX IF NOT EXISTS idx_audit_log_actor ON audit_log (actor, id)`,
    `CREATE INDEX IF NOT EXISTS idx_audit_log_error ON audit_log (id) WHERE error IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS idx_audit_log_action ON audit_log (action, id)`,
  ],
};
