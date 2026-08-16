// KILL QUERY on a dedicated connection rather than a pooled one. See
// postgres/cancel.ts for the reasoning — it applies harder here, because
// connectionLimit is 5: five simultaneous cancels would queue for the five
// connections held by the very queries they are cancelling, all time out, and
// destroy the entire pool.
import { createConnection } from "mysql2/promise";
import type { ConnectionConfig } from "@/lib/types";
import { DB_CANCEL_TIMEOUT_MS } from "@/config";
import { roleCredentials, type Role } from "../pool/pools-helper";
import { withTimeout } from "@/lib/timeout";

export async function cancelMysqlQuery(conn: ConnectionConfig, role: Role, threadId: number): Promise<void> {
  const { user, password } = roleCredentials(conn, role);
  await withTimeout(
    (async () => {
      const killer = await createConnection({
        host: conn.host,
        port: conn.port,
        database: conn.database,
        user,
        password,
        ssl: conn.ssl ? { rejectUnauthorized: false } : undefined,
        connectTimeout: DB_CANCEL_TIMEOUT_MS,
      });
      try {
        // KILL QUERY ends the running statement and leaves the session alive —
        // KILL alone (without QUERY) would drop the connection we are trying to
        // keep reusable.
        await killer.query("KILL QUERY ?", [threadId]);
      } finally {
        await killer.end().catch(() => {});
      }
    })(),
    DB_CANCEL_TIMEOUT_MS,
    `Timed out cancelling a query on "${conn.name}" (${role})`,
  );
}
