// One audit_log row as it actually comes back over the wire — snake_case
// column names (including the two computed ones, actor_email and
// connection_names, added by lib/metadata/store.ts's listAudit query), not
// reshaped anywhere between the SQLite row and the API response. Shared by
// listAudit's own return type and the audit tab that renders it, so the two
// can't drift the way this file's previous (unused, camelCase, wrong)
// AuditEntry type had already drifted from reality.
export interface AuditRow {
  id: number;
  actor: string; // the acting user's id
  actor_email: string | null; // joined from users; null once that account is gone
  action: string;
  sql: string | null;
  connections: string | null; // JSON array of connection ids
  connection_names: string | null; // the same array resolved to names, server-side
  row_count: number | null;
  duration_ms: number | null;
  error: string | null;
  created_at: string;
}
