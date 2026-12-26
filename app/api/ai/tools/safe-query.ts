import type { DBEngine } from "@/lib/types";
import type { DBClient } from "@/app/api/database/pool/pools-helper";
import { getDialect } from "@/app/api/database/registry";
import { ident } from "@/lib/database/query";

export function quoteTableIdent(engine: DBEngine, name: string): string {
  return ident(name, engine === "mongo" ? "duckdb" : engine);
}

export async function runReadOnlyQuery(
  client: DBClient,
  engine: DBEngine,
  sql: string,
  signal: AbortSignal,
): Promise<Awaited<ReturnType<DBClient["query"]>>> {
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
