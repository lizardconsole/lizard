import { sql, type Kysely } from "kysely";
import { DIALECT } from "@/lib/metadata";

export async function up(db: Kysely<unknown>): Promise<void> {
  if (DIALECT !== "postgres") return;
  await sql`CREATE INDEX IF NOT EXISTS idx_audit_log_connections ON audit_log USING GIN ((connections::jsonb))`.execute(db);
}
