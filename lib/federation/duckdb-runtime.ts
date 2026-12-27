import { DuckDBInstance, type DuckDBConnection, type DuckDBValue } from "@duckdb/node-api";
import type { ConnectionConfig } from "@/lib/types";
import { tmpdir } from "node:os";
import { DUCKDB_MEMORY_LIMIT, DUCKDB_THREADS, DUCKDB_URL, FEDERATED_QUERY_TIMEOUT } from "@/config";
import { joinRuntimePath } from "@/lib/resolve-path";
import { createGlobal } from "@/lib/global";
import { once, timeout } from "@/lib/promise";
import { logger } from "@/lib/logger";
import { onConnectionChange } from "@/lib/metadata/store";
import { ident, quote } from "@/lib/database/query";
import { uniqueSqlName } from "@/lib/uuid";
import { assertServerQueryAllowed, collectReferences } from "./duckdb-guard";
import { toDuckDBLiteral } from "./duckdb-literal";
import { parseDuckDBTarget, redactDuckDBUrl, type ServerTarget } from "./duckdb-target";

export const DUCKDB_TARGET = parseDuckDBTarget(DUCKDB_URL);
export const DUCKDB_TARGET_LABEL = redactDuckDBUrl(DUCKDB_URL);

const SERVER_ALIAS = "lizard_server";

const runtimeLog = logger.child({ component: "duckdb", target: DUCKDB_TARGET_LABEL });

export const LOCAL_INSTANCE_OPTIONS: Record<string, string> = {
  memory_limit: DUCKDB_MEMORY_LIMIT,
  threads: String(DUCKDB_THREADS),
  temp_directory: DUCKDB_TARGET.kind === "file" ? DUCKDB_TARGET.directory : joinRuntimePath(tmpdir(), "lizard-duckdb"),
};

export function createLocalInstance(): Promise<DuckDBInstance> {
  return DuckDBInstance.create(":memory:", LOCAL_INSTANCE_OPTIONS);
}

export interface Interruptible {
  interrupt(): void;
}

const INTERRUPT_RETRY_INTERVAL = 100;

export function interruptOnAbort(target: Interruptible, signal: AbortSignal): Disposable {
  let retry: NodeJS.Timeout | undefined;

  function interrupt() {
    try {
      target.interrupt();
    } catch {}
  }

  function start() {
    interrupt();
    retry = setInterval(interrupt, INTERRUPT_RETRY_INTERVAL);
  }

  if (signal.aborted) start();
  else signal.addEventListener("abort", start, { once: true });

  return {
    [Symbol.dispose]() {
      signal.removeEventListener("abort", start);
      clearInterval(retry);
    },
  };
}

export interface DuckDBSession extends Disposable {
  conn: DuckDBConnection;
  bounded<T>(work: Promise<T>, signal: AbortSignal, message: string, timeoutMs?: number): Promise<T>;
  interrupt(): void;
}

type CloseSession = (interrupted: boolean) => void;

function createSession(conn: DuckDBConnection, close: CloseSession): DuckDBSession {
  let inFlight: Promise<unknown> = Promise.resolve();
  let interrupted = false;
  return {
    conn,
    bounded(work, signal, message, timeoutMs = FEDERATED_QUERY_TIMEOUT) {
      inFlight = work.catch(() => {});
      return timeout(work, timeoutMs, { message, signal });
    },
    interrupt() {
      interrupted = true;
      try {
        conn.interrupt();
      } catch {}
    },
    [Symbol.dispose]() {
      void inFlight.finally(() => close(interrupted));
    },
  };
}

export async function openLocalSession(): Promise<DuckDBSession> {
  const instance = await createLocalInstance();
  const conn = await instance.connect();
  return createSession(conn, function close() {
    try {
      conn.closeSync();
    } catch {}
    try {
      instance.closeSync();
    } catch {}
  });
}

interface ServerState {
  getClient: once.cached.ByKey<DuckDBInstance>;
  attached: once.cached.ByKey<string>;
  staleNames: Set<string>;
}

interface AliasPool {
  idle: string[];
  count: number;
}

interface ServerLease {
  conn: DuckDBConnection;
  release(interrupted: boolean): void;
}

const server = createGlobal<ServerState>("duckdb.server", () => ({
  getClient: once.cached.byKey(),
  attached: once.cached.byKey(),
  staleNames: new Set(),
}));

const aliases = createGlobal<AliasPool>("duckdb.server.aliases", () => ({ idle: [], count: 0 }));

function leaseAlias(): string {
  return aliases.idle.pop() ?? `${SERVER_ALIAS}_${aliases.count++}`;
}

function returnAlias(alias: string): void {
  aliases.idle.push(alias);
}

async function retireAlias(instance: DuckDBInstance, alias: string): Promise<void> {
  const conn = await instance.connect();
  try {
    await conn.run(`DETACH DATABASE IF EXISTS ${alias}`);
  } finally {
    conn.closeSync();
  }
}

async function attachAlias(conn: DuckDBConnection, target: ServerTarget, alias: string): Promise<void> {
  const ssl = target.ssl ? "" : ", DISABLE_SSL true";
  await conn.run(`ATTACH IF NOT EXISTS ${quote(target.uri, "duckdb")} AS ${alias} (TOKEN ${quote(target.token, "duckdb")}${ssl})`);
  await conn.run(`CONNECT ${alias}`);
}

async function detachStaleNames(conn: DuckDBConnection): Promise<void> {
  for (const name of [...server.staleNames]) {
    server.staleNames.delete(name);
    try {
      await conn.run(`DETACH DATABASE IF EXISTS ${ident(name, "duckdb")}`);
    } catch (err) {
      server.staleNames.add(name);
      runtimeLog.warn({ err, name }, "failed to detach a changed connection from the DuckDB server; will retry");
    }
  }
}

async function connectToServer(target: ServerTarget): Promise<ServerLease> {
  const pending = server.getClient(target.uri, () => DuckDBInstance.create(":memory:"));
  const instance = await pending;
  const conn = await instance.connect();
  const alias = leaseAlias();
  function release(interrupted: boolean): void {
    try {
      conn.closeSync();
    } catch {}
    if (!interrupted) return returnAlias(alias);
    retireAlias(instance, alias).catch((err) => runtimeLog.warn({ err, alias }, "failed to detach an interrupted DuckDB server session"));
  }
  try {
    await attachAlias(conn, target, alias);
  } catch (e) {
    release(false);
    server.getClient.delete(target.uri, pending);
    server.attached = once.cached.byKey();
    runtimeLog.warn({ err: e instanceof Error ? e.message : String(e) }, "DuckDB server connection failed; will reattach");
    throw e;
  }
  await detachStaleNames(conn);
  return { conn, release };
}

export async function openServerSession(target: ServerTarget, signal: AbortSignal): Promise<DuckDBSession> {
  const connecting = connectToServer(target);
  try {
    const lease = await timeout(connecting, FEDERATED_QUERY_TIMEOUT, { message: "Timed out connecting to the DuckDB server", signal });
    return createSession(lease.conn, lease.release);
  } catch (e) {
    connecting.then((lease) => lease.release(false)).catch(() => {});
    throw e;
  }
}

export async function verifyDuckDBServer(): Promise<void> {
  if (DUCKDB_TARGET.kind !== "server") return;
  try {
    using session = await openServerSession(DUCKDB_TARGET, AbortSignal.timeout(FEDERATED_QUERY_TIMEOUT));
    await session.conn.run("SELECT 1");
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    throw new Error(`LIZARD_DUCKDB_URL (${DUCKDB_TARGET_LABEL}) — can't reach the DuckDB server or the token was rejected: ${reason}`, {
      cause: e,
    });
  }
}

export function ensureAttachedOnServer(db: DuckDBConnection, conn: ConnectionConfig, attach: () => Promise<void>): Promise<string> {
  return server.attached(conn.id, async () => {
    await db.run(`DETACH DATABASE IF EXISTS ${ident(conn.name, "duckdb")}`);
    await attach();
    return conn.name;
  });
}

export async function assertAllowedOnServer(db: DuckDBConnection, sql: string, connections: string[]): Promise<void> {
  const reader = await db.runAndReadAll(
    `SELECT json_serialize_sql(${quote(sql, "duckdb")}) AS ast, (SELECT list(database_name) FROM duckdb_databases()) AS databases`,
  );
  const [row] = reader.getRowObjectsJson() as { ast: string; databases: string[] }[];
  const ast = JSON.parse(row?.ast ?? "{}") as { error?: boolean; error_message?: string };
  if (ast.error) throw new Error(ast.error_message ?? "Could not parse the query");
  assertServerQueryAllowed(collectReferences(ast), connections, row?.databases ?? []);
}

async function forgetOnServer(connectionId: string): Promise<void> {
  if (DUCKDB_TARGET.kind !== "server") return;
  const pending = server.attached.peek(connectionId);
  if (!pending) return;
  server.attached.delete(connectionId, pending);
  const name = await pending.catch(() => null);
  if (!name) return;
  server.staleNames.add(name);
  const lease = await connectToServer(DUCKDB_TARGET);
  lease.release(false);
}

onConnectionChange((connectionId) => {
  forgetOnServer(connectionId).catch((err) =>
    runtimeLog.warn({ err, connectionId }, "failed to detach changed connection from DuckDB server"),
  );
});

export async function readAll(conn: DuckDBConnection, sql: string, params: unknown[] | undefined, remote: boolean) {
  if (!params?.length) return conn.runAndReadAll(sql);
  if (!remote) return conn.runAndReadAll(sql, params as DuckDBValue[]);
  const name = uniqueSqlName("lz");
  await conn.run(`PREPARE ${name} AS ${sql}`);
  try {
    return await conn.runAndReadAll(`EXECUTE ${name}(${params.map(toDuckDBLiteral).join(", ")})`);
  } finally {
    await conn.run(`DEALLOCATE ${name}`).catch(() => {});
  }
}
