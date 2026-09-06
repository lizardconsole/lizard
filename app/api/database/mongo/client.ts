// One MongoClient per (connection, role), mirroring lib/db/pools.ts (Postgres)
// and app/api/database/mysql/pool.ts (MySQL). MongoDB has no SQL and no
// server-enforced statement_timeout knob in the connection string, so reads
// carry a per-operation `maxTimeMS` (applied at each find/aggregate call site
// in data.ts) and the read role is used only for find/aggregate — never a
// write method. Writes go through the write client, which requires write
// credentials just like the relational engines.
import { MongoClient, type Db } from "mongodb";
import type { ConnectionConfig, DbEngine } from "@/lib/types";
import { poolKey, type Role } from "../pool/pools-helper";
import { logPoolError } from "@/lib/logger";
import { errorMessage, AbortError } from "@/lib/errors";

// Per-operation time budget for reads. There is no connection-level equivalent
// in MongoDB, so it is threaded through as `maxTimeMS` on each read op.
export const READ_MAX_TIME_MS = 10_000;
export const WRITE_MAX_TIME_MS = 15_000;

// Keyed on the *pending* client, not the connected one. Connecting is async, so
// caching only the resolved client let every caller that arrived during the
// first connect start its own — and the losers of the Map race were then
// unreachable, holding their sockets open forever. A cold Mongo connection sees
// exactly that: global search fans out 24 tables at once, introspection fans out
// per collection.
const clients = new Map<string, Promise<MongoClient>>();

// Same leak as the relational pools (app/api/database/pools.ts): without this,
// editing a connection's host/port/database/credentials would keep serving
// the pre-edit MongoClient forever (poolKey is just id:role, not a config
// fingerprint), and deleting a connection would leak its client(s) with no
// way to reach them again. Called from the connections API via closePools.
export function closePools(connectionId: string): void {
  for (const role of ["read", "write"] as const) {
    const key = poolKey(connectionId, role);
    const pending = clients.get(key);
    if (pending) {
      clients.delete(key);
      // A client still mid-connect has to be closed once it lands, not skipped.
      pending.then((c) => c.close()).catch(() => {});
    }
  }
}

interface MongoCredentials {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
  // Extra driver options as a URL query string (authSource, directConnection,
  // readPreference, replicaSet, …), preserved from the registered connection.
  options?: string | null;
}
export function buildMongoUri(c: MongoCredentials): string {
  const auth = c.user ? `${encodeURIComponent(c.user)}:${encodeURIComponent(c.password)}@` : "";
  const hostList = c.host
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean)
    .map((h) => (h.includes(":") ? h : `${h}:${c.port}`))
    .join(",");
  const isMultiHost = hostList.includes(",");
  const params = new URLSearchParams(c.options ?? "");
  if (!isMultiHost && !params.has("directConnection") && !params.has("replicaSet") && !params.has("readPreference")) {
    params.set("directConnection", "true");
  }
  if (!params.has("serverSelectionTimeoutMS")) params.set("serverSelectionTimeoutMS", "8000");
  if (!params.has("retryWrites")) params.set("retryWrites", "true");
  if (c.ssl && !params.has("tls") && !params.has("ssl")) params.set("tls", "true");
  const qs = params.toString();
  const dbSeg = c.database ? `/${encodeURIComponent(c.database)}` : "";
  return `mongodb://${auth}${hostList}${dbSeg}${qs ? `?${qs}` : ""}`;
}

function credsFor(conn: ConnectionConfig, role: Role): MongoCredentials {
  if (role === "write" && conn.readOnly) {
    throw new Error(`Connection "${conn.name}" is read-only`);
  }
  return {
    host: conn.host,
    port: conn.port,
    database: conn.database,
    user: role === "read" ? conn.readUser : conn.writeUser || conn.readUser,
    password: role === "read" ? conn.readPassword : (conn.writePassword ?? conn.readPassword ?? ""),
    ssl: conn.ssl,
    options: conn.options,
  };
}

// The `mongodb://` URI for a connection/role, for callers that need a
// connection string rather than a live client — e.g. the DuckDB federation
// engine's `ATTACH ... (TYPE MONGO)`, which mirrors connectionUri() in
// postgres/pool.ts for the same purpose.
export function mongoConnectionUri(conn: ConnectionConfig, role: Role): string {
  return buildMongoUri(credsFor(conn, role));
}

// A cached, connected MongoClient for this connection/role. The MongoClient
// maintains its own internal connection pool, so one client per key is the
// documented reuse model (unlike pg/mysql where we cache a pool).
export async function getMongoClient(conn: ConnectionConfig, role: Role): Promise<MongoClient> {
  const key = poolKey(conn.id, role);
  let pending = clients.get(key);
  if (!pending) {
    const client = new MongoClient(buildMongoUri(credsFor(conn, role)), { maxPoolSize: 5 });
    client.on("error", (err) => logPoolError({ connection: conn.name, engine: conn.engine, role }, err));
    // Cached before the await, so concurrent callers share this one connect
    // instead of racing to create clients that then leak. A failed connect
    // evicts itself so the next call retries rather than replaying the error.
    pending = client.connect().catch((e) => {
      if (clients.get(key) === pending) clients.delete(key);
      throw e;
    });
    clients.set(key, pending);
  }
  return pending;
}

// The Db handle for a connection/role. Mongo has no schema namespace, so — like
// MySQL — the connection's database name is the single synthetic schema.
export async function getMongoDb(conn: ConnectionConfig, role: Role): Promise<Db> {
  const client = await getMongoClient(conn, role);
  return client.db(conn.database);
}

export interface MongoProbeConfig {
  engine?: DbEngine;
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
  options?: string | null;
}

export interface DiscoverMongoDatabasesConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password?: string;
  ssl: boolean;
  options?: string | null;
}

export async function probeMongo(cfg: MongoProbeConfig, signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) throw signal.reason ?? new AbortError();
  const client = new MongoClient(buildMongoUri(cfg), {
    maxPoolSize: 1,
    serverSelectionTimeoutMS: 1_500,
    connectTimeoutMS: 1_500,
  });

  return new Promise<string | null>((resolve, reject) => {
    let settled = false;
    function finish(result: string | null) {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener("abort", onAbort);
      client.close().catch(() => {});
      resolve(result);
    }
    function onAbort() {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener("abort", onAbort);
      client.close().catch(() => {});
      reject(signal?.reason ?? new AbortError());
    }
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });

    client
      .connect()
      .then(async () => {
        if (signal?.aborted) return onAbort();
        await client.db(cfg.database || "admin").command({ ping: 1 });
        finish(null);
      })
      .catch((e) => {
        if (signal?.aborted) onAbort();
        else finish(errorMessage(e));
      });
  });
}

// Enumerate databases on the server, for the connection form's database picker.
// Requires the `listDatabases` privilege; returns [] when it is not granted.
export async function discoverMongoDatabases(cfg: DiscoverMongoDatabasesConfig): Promise<string[]> {
  const client = new MongoClient(buildMongoUri({ ...cfg, password: cfg.password ?? "" }), { maxPoolSize: 1 });
  try {
    await client.connect();
    const res = await client.db().admin().listDatabases({ nameOnly: true });
    return res.databases
      .map((d) => d.name)
      .filter((n) => !["admin", "local", "config"].includes(n))
      .sort();
  } catch {
    return [];
  } finally {
    await client.close().catch(() => {});
  }
}
