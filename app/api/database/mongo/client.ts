import { MongoClient, type Db } from "mongodb";
import type { ConnectionConfig, DbEngine } from "@/lib/types";
import { poolKey, type Role } from "../pool/pools-helper";
import { logPoolError } from "@/lib/logger";
import { errorMessage, AbortError } from "@/lib/errors";
import { forMongo } from "@/lib/federation/dsn";
import { onConnectionChange } from "@/lib/metadata/store";

export const READ_MAX_TIME_MS = 10_000;
export const WRITE_MAX_TIME_MS = 15_000;

const clients = new Map<string, Promise<MongoClient>>();

export function closePools(connectionId: string): void {
  for (const role of ["read", "write"] as const) {
    const key = poolKey(connectionId, role);
    const pending = clients.get(key);
    if (pending) {
      clients.delete(key);
      pending.then((c) => c.close()).catch(() => {});
    }
  }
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

export async function getMongoClient(conn: ConnectionConfig, role: Role): Promise<MongoClient> {
  const key = poolKey(conn.id, role);
  let pending = clients.get(key);
  if (!pending) {
    const client = new MongoClient(buildMongoUri(credsFor(conn, role)), { maxPoolSize: 5 });
    client.on("error", (err) => logPoolError({ connection: conn.name, engine: conn.engine, role }, err));
    pending = client.connect().catch((e) => {
      if (clients.get(key) === pending) clients.delete(key);
      throw e;
    });
    clients.set(key, pending);
  }
  return pending;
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
