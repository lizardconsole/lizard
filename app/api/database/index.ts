import type { ConnectionConfig, AbortOptions } from "@/lib/types";
import type { Role, DbClient } from "./pool/pools-helper";
import { getPostgresClient } from "./postgres/pool";
import { getMysqlClient } from "@/app/api/database/mysql/pool";
import { MongoDuckdbClient } from "./mongo/duckdb-client";

export async function getClient(
  conn: ConnectionConfig,
  role: Role,
  timezone: string,
  opts: AbortOptions,
): Promise<DbClient> {
  if (conn.engine === "postgres") return getPostgresClient(conn, role, timezone, opts);
  if (conn.engine === "mysql") {
    return getMysqlClient(conn, role, timezone, opts);
  }
  if (conn.engine === "mongo") {
    if (role !== "read") {
      throw new Error(`Engine "mongo" has no writable SQL client — use the native mongo driver for writes`);
    }
    return new MongoDuckdbClient(conn, timezone);
  }
  throw new Error(`Engine "${conn.engine}" is not supported yet`);
}
