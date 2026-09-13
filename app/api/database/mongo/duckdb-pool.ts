import { DuckDBInstance } from "@duckdb/node-api";
import type { ConnectionConfig } from "@/lib/types";
import { mongoConnectionUri } from "@/app/api/database/mongo/client";
import { getDriver } from "@/app/api/database/registry";
import { quoteIdentifier, quoteLiteral } from "@/lib/utils";
import { POOL_IDLE_TTL_MS } from "@/config";
import { PoolRegistry } from "../pool/registry";

function poolKey(connectionId: string, timezone: string): string {
  return `${connectionId}:${timezone}`;
}

const instances = new PoolRegistry<Promise<DuckDBInstance>>({
  idleMs: POOL_IDLE_TTL_MS,
  dispose: (pending) => void pending.then((db) => db.closeSync()).catch(() => {}),
});

async function attachAndLock(conn: ConnectionConfig, timezone: string): Promise<DuckDBInstance> {
  const instance = await DuckDBInstance.create(":memory:");
  try {
    const setup = await instance.connect();
    try {
      await setup.run("INSTALL mongo FROM community; LOAD mongo;");
      await setup.run(
        `ATTACH ${quoteLiteral(mongoConnectionUri(conn, "read"))} AS ${quoteIdentifier(conn.name)} (TYPE MONGO)`,
      );
      const schema = getDriver(conn.engine).defaultSchema(conn);
      await setup.run(`USE ${quoteIdentifier(conn.name)}.${quoteIdentifier(schema)}`);
      if (timezone) await setup.run("SET TimeZone=?", [timezone]);
      await setup.run("SET disabled_filesystems='LocalFileSystem'");
      await setup.run("SET lock_configuration=true");
    } finally {
      setup.disconnectSync();
    }
    return instance;
  } catch (e) {
    try {
      instance.closeSync();
    } catch {}
    throw e;
  }
}

export function getPooledMongoDuckDBInstance(conn: ConnectionConfig, timezone: string): Promise<DuckDBInstance> {
  const key = poolKey(conn.id, timezone);
  let pending = instances.get(key);
  if (!pending) {
    pending = attachAndLock(conn, timezone).catch((e) => {
      if (instances.get(key) === pending) instances.delete(key);
      throw e;
    });
    instances.set(key, pending);
  }
  return pending;
}

export function closePools(connectionId: string): void {
  for (const key of instances.keys()) {
    if (key.startsWith(`${connectionId}:`)) instances.delete(key);
  }
}
