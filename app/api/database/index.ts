import type { ConnectionConfig } from "@/lib/types";
import type { Role, DbClient, AbortOptions } from "./pools-helper";
import { getPostgresClient } from "./postgres/pool";
import { getMysqlClient } from "@/app/api/database/mysql/pool";

// Thin per-engine dispatcher — the actual connection-acquire/timezone-stamp/
// instrument work lives in getPostgresClient below and mysql/pool.ts's
// getMysqlClient, one function per engine instead of one function branching
// on conn.engine. `timezone` is required, not optional: every caller resolves
// it via requestTimezone() (or a value threaded from it) before reaching
// here, and a caller that forgot to isn't a case to silently default —
// that's exactly the bug (browse/CRUD queries rendering the wrong zone) an
// omitted-timezone default here previously let happen unnoticed.

// `opts.signal` aborts the *acquire* — the wait for a pool connection, which
// under contention runs to DB_ACQUIRE_TIMEOUT_MS for a request that may already
// be gone. Distinct from DbClient.query's signal, which cancels a statement
// once a connection is in hand; both take the same shape deliberately.
export async function getClient(
  conn: ConnectionConfig,
  role: Role,
  timezone: string,
  opts?: AbortOptions,
): Promise<DbClient> {
  if (conn.engine === "postgres") return getPostgresClient(conn, role, timezone, opts);
  if (conn.engine === "mysql") {
    return getMysqlClient(conn, role, timezone, opts);
  }
  throw new Error(`Engine "${conn.engine}" is not supported yet`);
}
