import type { DbEngine } from "@/lib/types";
import type { DbClient } from "@/app/api/database/pool/pools-helper";
import { getDialect } from "@/app/api/database/registry";
import { quoteIdentifier } from "@/lib/utils";

export function quoteTableIdent(engine: DbEngine, name: string): string {
  return engine === "mysql" ? getDialect("mysql").quoteIdent(name) : quoteIdentifier(name);
}

export async function runReadOnlyQuery(
  client: DbClient,
  engine: DbEngine,
  sql: string,
  signal: AbortSignal,
): Promise<Awaited<ReturnType<DbClient["query"]>>> {
  if (engine !== "postgres" && engine !== "mysql") {
    return client.query(sql, undefined, { signal });
  }
  const dialect = getDialect(engine);
  try {
    for (const stmt of dialect.beginReadOnly()) await client.query(stmt, undefined, { signal });
    const res = await client.query(sql, undefined, { signal });
    await client.commit();
    return res;
  } catch (e) {
    await client.rollback().catch(() => {});
    throw e;
  }
}
