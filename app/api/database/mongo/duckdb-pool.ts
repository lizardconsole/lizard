// Pools the expensive half of a Mongo connection's ad-hoc SQL access via
// duckdb (see ../mongo/duckdb-client.ts) — installing the mongo extension
// and ATTACHing the connection, a real network round-trip much like
// acquiring a pooled postgres/mysql connection (../postgres/pool.ts,
// ../mysql/pool.ts) — so repeat queries against the same connection don't
// pay that cost every time. Scoped to mongo only: the general federated
// (multi-connection) engine (lib/federation/duckdb.ts) stays untouched and
// keeps attaching fresh per query, since the set of connections it joins
// varies per query and doesn't fit a simple per-connection pool key.
//
// Keyed by (connectionId, timezone) rather than just connectionId: `SET
// TimeZone` has to run before `SET lock_configuration=true` locks the
// sandbox down, so a pooled instance can't be retimezoned after the fact.
// Postgres/mysql pools sidestep the equivalent problem by re-stamping
// timezone on every checkout (see CLIENT_TIMEZONE in
// ../pools-helper.ts) — not available here, since checkout can't SET
// anything post-lock. A different timezone just gets its own pooled
// instance instead.
//
// What's pooled is the DuckDBInstance (the attached database + its locked
// sandbox); every query still gets its own fresh DuckDBConnection via
// instance.connect() — cheap, and the right concurrency unit: ATTACHed
// catalog state lives on the instance and is visible to every connection off
// it, while two queries on separate connections run independently, so one
// query's interrupt/timeout can't touch another's.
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

// Idle instances are closed and forgotten rather than kept for the life of
// the process — see PoolRegistry and POOL_IDLE_TTL_MS.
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
      // Pins both catalog and default schema so a plain "schema"."table" (or
      // even a bare "table") resolves without the ambiguity a catalog-only USE
      // would leave — see mongo/duckdb-client.ts's doc comment. ATTACH/catalog
      // state lives on the instance, shared by every connection it hands out.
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
    // Nothing pooled this instance yet (the caller hasn't cached this
    // promise's resolution — a rejected promise never reaches
    // PoolRegistry's dispose), so this is the only chance to close it before
    // it leaks. Bad credentials, an unreachable mongo host, or a failed
    // `INSTALL mongo` all land here after DuckDBInstance.create already
    // succeeded.
    try {
      instance.closeSync();
    } catch {
      /* already gone */
    }
    throw e;
  }
}

export function getPooledMongoDuckDBInstance(conn: ConnectionConfig, timezone: string): Promise<DuckDBInstance> {
  const key = poolKey(conn.id, timezone);
  let pending = instances.get(key);
  if (!pending) {
    pending = attachAndLock(conn, timezone).catch((e) => {
      // A failed ATTACH/lock leaves nothing worth caching — the next caller
      // should get a clean retry, not this rejection forever.
      if (instances.get(key) === pending) instances.delete(key);
      throw e;
    });
    instances.set(key, pending);
  }
  return pending;
}

// Called (alongside postgres/mysql/mongo-native's own closePools — see
// ../pools.ts) from the connections API on update/delete, so editing a
// connection's host/credentials or deleting it doesn't leave a pooled
// instance serving the pre-edit config forever.
export function closePools(connectionId: string): void {
  for (const key of instances.keys()) {
    if (key.startsWith(`${connectionId}:`)) instances.delete(key);
  }
}
