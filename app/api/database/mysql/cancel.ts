import { createConnection } from "mysql2/promise";
import type { ConnectionConfig } from "@/lib/types";
import { DATABASE_CANCEL_TIMEOUT } from "@/config";
import { roleCredentials, type Role } from "../pool/pools-helper";
import { timeout } from "@/lib/promise";

export async function cancelMysqlQuery(conn: ConnectionConfig, role: Role, threadId: number): Promise<void> {
  const { user, password } = roleCredentials(conn, role);
  await timeout(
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
    { message: `Timed out cancelling a query on "${conn.name}" (${role})` },
  );
}
