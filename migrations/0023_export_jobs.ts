import type { Migration } from "./runner";

// Table export moved from "run one query, buffer it all, respond" to a
// direct-or-queued split (see app/api/data/crud.ts's runExport): small
// exports still stream straight back in the request, but anything over the
// row threshold becomes a job whose progress the client polls for and whose
// output streams from a temp file on disk (data/exports/<id>.<ext>) instead
// of living in memory. This table is that job's record — also what backs
// the "Exports" settings tab (a user's own job history) via user_id.
//
// filters/combinator/sort/sort_dir/search/columns/label_columns are stored
// so the background write can redrive the same query the request described —
// the HTTP request that created the job returns immediately and doesn't stay
// open for the export to finish.
//
// No age tiers, just a row cap on staleness via a TTL prune-on-insert (see
// pruneExportJobs) — same simpler-sibling relationship dashboard_versions
// has to the audit log's retention policy.
export const migration: Migration = {
  id: "0023_export_jobs",
  up: () => [
    `CREATE TABLE export_jobs (
      id TEXT PRIMARY KEY,
      connection_id TEXT NOT NULL,
      schema TEXT,
      table_name TEXT NOT NULL,
      format TEXT NOT NULL,
      row_limit INTEGER NOT NULL,
      columns TEXT NOT NULL,
      label_columns TEXT NOT NULL,
      filters TEXT,
      combinator TEXT,
      sort TEXT,
      sort_dir TEXT,
      search TEXT,
      status TEXT NOT NULL,
      row_count INTEGER,
      file_path TEXT,
      error TEXT,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT
    )`,
    `CREATE INDEX idx_export_jobs_created_at ON export_jobs(created_at)`,
    // Backs the Exports settings tab's "my job history" query.
    `CREATE INDEX idx_export_jobs_user ON export_jobs(user_id, created_at)`,
  ],
};
