// Cancelling a Postgres query needs a second connection, and it deliberately
// does NOT come from the pool.
//
// Borrowing one creates a circular wait: the connections a cancel needs are the
// ones held by the queries being cancelled, so a burst of cancels queues behind
// the exhaustion it exists to relieve, times out, and falls back to destroying
// every connection — the churn the out-of-band cancel was built to avoid, and
// it degrades exactly under load. A dedicated connection costs one handshake,
// which is what the fallback would have cost anyway, and keeps the warm pooled
// connection instead of throwing it away.
//
// Unbounded connection growth isn't a risk here: a cancel targets a query that
// is in flight, and no more queries can be in flight than the pool's own max
// (12 read / 5 write), so concurrent cancel connections are bounded by that and
// each one is short-lived.
import { Client } from "pg";
import type { ConnectionConfig } from "@/lib/types";
import { DB_CANCEL_TIMEOUT_MS } from "@/config";
import { roleCredentials, type Role } from "../pool/pools-helper";
import { withTimeout } from "@/lib/timeout";

export async function cancelPostgresBackend(conn: ConnectionConfig, role: Role, processID: number): Promise<void> {
  // Same role as the query being cancelled: pg_cancel_backend requires the
  // caller to be that backend's own user (or a superuser), so a read connection
  // cannot cancel a write backend.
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
