import { MongoClient, type Db } from "mongodb";
import type { ConnectionConfig, DbEngine } from "@/lib/types";
import type { Role } from "../pool/pools-helper";
import { PoolRegistry } from "../pool/registry";
import { logPoolError } from "@/lib/logger";
import { errorMessage, AbortError } from "@/lib/errors";
import { forMongo } from "@/lib/federation/dsn";
import { onConnectionChange } from "@/lib/metadata/store";
import { disposable } from "@/lib/utils";
import { POOL_EXTRA_CONNECTION_IDLE_TTL, POOL_IDLE_TTL, POOL_MIN_SIZE, POOL_READ_MAX_SIZE, POOL_WRITE_MAX_SIZE } from "@/config";

export const READ_MAX_TIME_MS = 10_000;
export const WRITE_MAX_TIME_MS = 15_000;

function createClient(conn: ConnectionConfig, role: Role): Promise<MongoClient> & AsyncDisposable {
  const client = new MongoClient(buildMongoUri(credsFor(conn, role)), {
    maxPoolSize: role === "read" ? POOL_READ_MAX_SIZE : POOL_WRITE_MAX_SIZE,
    minPoolSize: POOL_MIN_SIZE,
    maxIdleTimeMS: POOL_EXTRA_CONNECTION_IDLE_TTL,
  });
  client.on("error", (err) => logPoolError({ connection: conn.name, engine: conn.engine, role }, err));
  return disposable(client.connect(), () => client.close());
}

const clients = new PoolRegistry(createClient, {
  name: "mongo",
  idleMs: POOL_IDLE_TTL,
  key: (conn: ConnectionConfig, role: Role) => [conn.id, role],
  settled: (pending) => pending,
});

export function closePools(connectionId: string): void {
  for (const role of ["read", "write"] as const) clients.delete([connectionId, role]);
}

onConnectionChange(closePools);

interface MongoCredentials {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
  options: string | null | undefined;
}
export function buildMongoUri({ options, ...c }: MongoCredentials): string {
  return forMongo(options === undefined ? c : { ...c, options });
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

export function mongoConnectionUri(conn: ConnectionConfig, role: Role): string {
  return buildMongoUri(credsFor(conn, role));
}

export function getMongoClient(conn: ConnectionConfig, role: Role): Promise<MongoClient> {
  return clients.acquire(conn, role);
}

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
  options: string | null | undefined;
}

export interface DiscoverMongoDatabasesConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string | undefined;
  ssl: boolean;
  options: string | null | undefined;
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
