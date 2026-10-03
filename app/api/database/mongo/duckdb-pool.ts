import { DuckDBInstance } from "@duckdb/node-api";
import type { ConnectionConfig } from "@/lib/types";
import { mongoConnectionUri } from "@/app/api/database/mongo/client";
import { quoteIdentifier, quoteLiteral } from "@/lib/utils";
import { POOL_IDLE_TTL_MS } from "@/config";
import { PoolRegistry } from "../pool/registry";
import { onConnectionChange } from "@/lib/metadata/store";

const instances = new PoolRegistry<Promise<DuckDBInstance>>({
  idleMs: POOL_IDLE_TTL_MS,
  dispose: (pending) => void pending.then((db) => db.closeSync()).catch(() => {}),
});

async function attachAndLock(conn: ConnectionConfig): Promise<DuckDBInstance> {
  const instance = await DuckDBInstance.create(":memory:");
  try {
    const setup = await instance.connect();
    try {
      await setup.run("INSTALL mongo FROM community; LOAD mongo;");
      await setup.run(`ATTACH ${quoteLiteral(mongoConnectionUri(conn, "read"))} AS ${quoteIdentifier(conn.name)} (TYPE MONGO)`);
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

export function getPooledMongoDuckDBInstance(conn: ConnectionConfig): Promise<DuckDBInstance> {
  let pending = instances.get(conn.id);
  if (!pending) {
    pending = attachAndLock(conn).catch((e) => {
      if (instances.get(conn.id) === pending) instances.delete(conn.id);
      throw e;
    });
    instances.set(conn.id, pending);
  }
  return pending;
}

export function closePools(connectionId: string): void {
  instances.delete(connectionId);
}

onConnectionChange(closePools);
