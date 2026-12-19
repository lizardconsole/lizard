import { createConnection } from "mysql2/promise";
import type { ConnectionConfig } from "@/lib/types";
import { DATABASE_CANCEL_TIMEOUT } from "@/config";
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
        ...(conn.ssl && { ssl: { rejectUnauthorized: false } }),
        connectTimeout: DATABASE_CANCEL_TIMEOUT,
      });
      try {
        await killer.query("KILL QUERY ?", [threadId]);
      } finally {
        await killer.end().catch(() => {});
      }
    })(),
    DATABASE_CANCEL_TIMEOUT,
    `Timed out cancelling a query on "${conn.name}" (${role})`,
  );
}
