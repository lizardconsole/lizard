import type { ConnectionConfig } from "@/lib/types";
import type { ConnectionParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { permission } from "@/lib/auth/permission";
import { readableConnectionIds } from "@/lib/auth/store";
import { getConnection } from "@/lib/metadata/store";
import { logger } from "@/lib/logger";
import { requestTimezone } from "@/lib/timezone";
import { DATABASE_SIZE_TIMEOUT_MS } from "@/config";
import { getClient } from "@/app/api/database";
import { getMongoDb } from "@/app/api/database/mongo/client";
import { NextResponse } from "next/server";

export interface DatabaseSize {
  sizeBytes: number | null;
}

const SIZE_SQL: Partial<Record<ConnectionConfig["engine"], string>> = {
  postgres: `SELECT pg_database_size(current_database()) AS size`,
  mysql: `SELECT SUM(data_length + index_length) AS size FROM information_schema.tables WHERE table_schema = ?`,
};

async function databaseSize(conn: ConnectionConfig): Promise<number | null> {
  const signal = AbortSignal.timeout(DATABASE_SIZE_TIMEOUT_MS);
  if (conn.engine === "mongo") {
    const db = await getMongoDb(conn, "read");
    const stats = await db.stats({ maxTimeMS: DATABASE_SIZE_TIMEOUT_MS });
    if (stats.storageSize == null && stats.indexSize == null) return null;
    return Number(stats.storageSize ?? 0) + Number(stats.indexSize ?? 0);
  }
  const sql = SIZE_SQL[conn.engine];
  if (!sql) return null;
  using client = await getClient(conn, "read", await requestTimezone(), { signal });
  const res = await client.query(sql, conn.engine === "mysql" ? [conn.database] : undefined, { signal });
  const size = res.rows[0]?.size;
  return size == null ? null : Number(size);
}

export async function GET(_req: Request, { params }: ParamsProps<ConnectionParams>) {
  try {
    const user = await permission();
    const { connection } = await params;
    const conn = await getConnection(connection);
    if (!conn || conn.disabled) {
      return NextResponse.json({ error: "Connection not found" }, { status: 404 });
    }
    const readable = await readableConnectionIds(user);
    if (readable !== "all" && !readable.has(conn.id)) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }
    let result: DatabaseSize;
    try {
      result = { sizeBytes: await databaseSize(conn) };
    } catch (err) {
      logger.warn({ err, connectionId: conn.id }, "database size unavailable");
      result = { sizeBytes: null };
    }
    return ok(result);
  } catch (e) {
    return fail(e);
  }
}
