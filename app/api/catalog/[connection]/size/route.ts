import type { ConnectionConfig } from "@/lib/types";
import type { ConnectionParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { permission } from "@/lib/auth/permission";
import { readableConnectionIds } from "@/lib/auth/store";
import { getConnection } from "@/lib/metadata/store";
import { logger } from "@/lib/logger";
import { getPool } from "@/app/api/database/postgres/pool";
import { getMysqlPool } from "@/app/api/database/mysql/pool";
import { getMongoDb, READ_MAX_TIME_MS } from "@/app/api/database/mongo/client";
import { NextResponse } from "next/server";

export interface DatabaseSize {
  sizeBytes: number | null;
}

interface SizeRow {
  size: string | number | null;
}

async function databaseSize(conn: ConnectionConfig): Promise<number | null> {
  if (conn.engine === "postgres") {
    const res = await getPool(conn, "read").query<SizeRow>(`SELECT pg_database_size(current_database()) AS size`);
    return res.rows[0]?.size == null ? null : Number(res.rows[0].size);
  }
  if (conn.engine === "mysql") {
    const [rows] = await getMysqlPool(conn, "read").query(
      `SELECT SUM(data_length + index_length) AS size FROM information_schema.tables WHERE table_schema = ?`,
      [conn.database],
    );
    const [row] = rows as SizeRow[];
    return row?.size == null ? null : Number(row.size);
  }
  if (conn.engine === "mongo") {
    const db = await getMongoDb(conn, "read");
    const stats = await db.stats({ maxTimeMS: READ_MAX_TIME_MS });
    if (stats.storageSize == null && stats.indexSize == null) return null;
    return Number(stats.storageSize ?? 0) + Number(stats.indexSize ?? 0);
  }
  return null;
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
