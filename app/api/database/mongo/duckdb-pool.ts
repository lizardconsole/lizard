import type { DuckDBInstance } from "@duckdb/node-api";
import { createLocalInstance } from "@/lib/federation/duckdb-runtime";
import type { ConnectionConfig } from "@/lib/types";
import { mongoConnectionUri } from "@/app/api/database/mongo/client";
import { ident, quote } from "@/lib/database/query";
import { DUCKDB_MAX_INSTANCES, POOL_IDLE_TTL } from "@/config";
import { PoolRegistry } from "../pool/registry";
import { onConnectionChange } from "@/lib/metadata/store";
import { disposable } from "@/lib/utils";

async function attachAndLock(conn: ConnectionConfig): Promise<DuckDBInstance> {
  const instance = await createLocalInstance();
  try {
    const setup = await instance.connect();
    try {
      await setup.run("INSTALL mongo FROM community; LOAD mongo;");
      await setup.run(`ATTACH ${quote(mongoConnectionUri(conn, "read"), "duckdb")} AS ${ident(conn.name, "duckdb")} (TYPE MONGO)`);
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

function createInstance(conn: ConnectionConfig): Promise<DuckDBInstance> & AsyncDisposable {
  const pending = attachAndLock(conn);
  return disposable(pending, () => pending.then((db) => db.closeSync()));
}

const instances = new PoolRegistry(createInstance, {
  name: "mongo-sql",
  idleMs: POOL_IDLE_TTL,
  maxSize: DUCKDB_MAX_INSTANCES,
  key: (conn: ConnectionConfig) => [conn.id],
  settled: (pending) => pending,
});

export function getPooledMongoDuckDBInstance(conn: ConnectionConfig): Promise<DuckDBInstance> {
  return instances.acquire(conn);
}

export function closePools(connectionId: string): void {
  instances.delete([connectionId]);
}

onConnectionChange(closePools);
