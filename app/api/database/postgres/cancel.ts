import { Client } from "pg";
import type { ConnectionConfig } from "@/lib/types";
import { DATABASE_CANCEL_TIMEOUT } from "@/config";
import { roleCredentials, type Role } from "../pool/pools-helper";
import { timeout } from "@/lib/promise";

export async function cancelPostgresBackend(conn: ConnectionConfig, role: Role, processID: number): Promise<void> {
  const { user, password } = roleCredentials(conn, role);
  const client = new Client({
    host: conn.host,
    port: conn.port,
    database: conn.database,
    user,
    password,
    ssl: conn.ssl ? { rejectUnauthorized: false } : undefined,
    connectionTimeoutMillis: DATABASE_CANCEL_TIMEOUT,
  });
  await timeout(
    (async () => {
      await client.connect();
      try {
        await client.query("SELECT pg_cancel_backend($1)", [processID]);
      } finally {
        await client.end().catch(() => {});
      }
    })(),
    DATABASE_CANCEL_TIMEOUT,
    { message: `Timed out cancelling a query on "${conn.name}" (${role})` },
  );
}
