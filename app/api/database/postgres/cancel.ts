import { Client } from "pg";
import type { ConnectionConfig } from "@/lib/types";
import { DB_CANCEL_TIMEOUT_MS } from "@/config";
import { roleCredentials, type Role } from "../pool/pools-helper";
import { withTimeout } from "@/lib/timeout";

export async function cancelPostgresBackend(conn: ConnectionConfig, role: Role, processID: number): Promise<void> {
  const { user, password } = roleCredentials(conn, role);
  const client = new Client({
    host: conn.host,
    port: conn.port,
    database: conn.database,
    user,
    password,
    ssl: conn.ssl ? { rejectUnauthorized: false } : undefined,
    connectionTimeoutMillis: DB_CANCEL_TIMEOUT_MS,
  });
  await withTimeout(
    (async () => {
      await client.connect();
      try {
        await client.query("SELECT pg_cancel_backend($1)", [processID]);
      } finally {
        await client.end().catch(() => {});
      }
    })(),
    DB_CANCEL_TIMEOUT_MS,
    `Timed out cancelling a query on "${conn.name}" (${role})`,
  );
}
