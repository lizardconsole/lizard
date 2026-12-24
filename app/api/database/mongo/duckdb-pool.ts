import type { DuckDBInstance } from "@duckdb/node-api";
import { createLocalInstance } from "@/lib/federation/duckdb-runtime";
import type { ConnectionConfig } from "@/lib/types";
import { mongoConnectionUri } from "@/app/api/database/mongo/client";
import { ident, quote } from "@/lib/database/query";
import { DUCKDB_MAX_INSTANCES } from "@/config";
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

interface PooledInstance {
  instance: DuckDBInstance;
  leases: number;
  retired: boolean;
}

export interface MongoInstanceLease extends Disposable {
  instance: DuckDBInstance;
}

function closeIfIdle(pooled: PooledInstance): void {
  if (!pooled.retired || pooled.leases > 0) return;
  try {
    pooled.instance.closeSync();
  } catch {}
}

function retire(pooled: PooledInstance): void {
  pooled.retired = true;
  closeIfIdle(pooled);
}

function createInstance(conn: ConnectionConfig): Promise<PooledInstance> & AsyncDisposable {
  const pending = attachAndLock(conn).then((instance): PooledInstance => ({ instance, leases: 0, retired: false }));
  return disposable(pending, () => pending.then(retire));
}

const instances = new PoolRegistry(createInstance, {
  name: "mongo-sql",
  maxSize: DUCKDB_MAX_INSTANCES,
  key: (conn: ConnectionConfig) => [conn.id],
  settled: (pending) => pending,
});

export async function acquireMongoDuckDBInstance(conn: ConnectionConfig): Promise<MongoInstanceLease> {
  for (;;) {
    const pooled = await instances.acquire(conn);
    if (pooled.retired) continue;
    pooled.leases++;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      pooled.leases--;
      closeIfIdle(pooled);
    };
    return { instance: pooled.instance, [Symbol.dispose]: release };
  }
}

export function closePools(connectionId: string): void {
  instances.delete([connectionId]);
}

onConnectionChange(closePools);
