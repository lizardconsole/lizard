export interface AuditRow {
  id: number;
  actor: string;
  actor_email: string | null;
  action: string;
  sql: string | null;
  connections: string | null;
  connection_names: string | null;
  row_count: number | null;
  duration_ms: number | null;
  error: string | null;
  created_at: string;
}
