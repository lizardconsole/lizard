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
import type { DuckDBSession } from "@/lib/database/duckdb/session";
import { LocalSession } from "@/lib/database/duckdb/local-session";
import { ServerSession } from "@/lib/database/duckdb/server-session";
import { uniqueSqlName } from "@/lib/uuid";
import { assertServerQueryAllowed, collectReferences } from "./duckdb-guard";
import { toDuckDBLiteral } from "./duckdb-literal";
import { parseDuckDBTarget, redactDuckDBUrl, type ServerTarget } from "./duckdb-target";

export const DUCKDB_TARGET = parseDuckDBTarget(DUCKDB_URL);
export const DUCKDB_TARGET_LABEL = redactDuckDBUrl(DUCKDB_URL);

const runtimeLog = logger.child({ component: "duckdb", target: DUCKDB_TARGET_LABEL });

export const LOCAL_INSTANCE_OPTIONS: Record<string, string> = {
  memory_limit: DUCKDB_MEMORY_LIMIT,
  threads: String(DUCKDB_THREADS),
  temp_directory: DUCKDB_TARGET.kind === "file" ? DUCKDB_TARGET.directory : joinRuntimePath(tmpdir(), "lizard-duckdb"),
};

export function createLocalInstance(): Promise<DuckDBInstance> {
  return DuckDBInstance.create(":memory:", LOCAL_INSTANCE_OPTIONS);
}

export async function openLocalSession(): Promise<DuckDBSession> {
  const instance = await createLocalInstance();
  return new LocalSession(instance, await instance.connect());
}

interface ServerState {
  getClient: once.cached.ByKey<DuckDBInstance>;
  attached: once.cached.ByKey<string>;
  staleNames: Set<string>;
}

const server = createGlobal<ServerState>("duckdb.server", () => ({
  getClient: once.cached.byKey(),
  attached: once.cached.byKey(),
  staleNames: new Set(),
}));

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

async function connectToServer(target: ServerTarget): Promise<ServerSession> {
  const pending = server.getClient(target.uri, () => DuckDBInstance.create(":memory:"));
  try {
    const session = await ServerSession.connect(await pending, target);
    await detachStaleNames(session.conn);
    return session;
  } catch (e) {
    server.getClient.delete(target.uri, pending);
    server.attached = once.cached.byKey();
    runtimeLog.warn({ err: e instanceof Error ? e.message : String(e) }, "DuckDB server connection failed; will reattach");
    throw e;
  }
}

export async function openServerSession(target: ServerTarget, signal: AbortSignal): Promise<DuckDBSession> {
  const connecting = connectToServer(target);
  try {
    return await timeout(connecting, FEDERATED_QUERY_TIMEOUT, { message: "Timed out connecting to the DuckDB server", signal });
  } catch (e) {
    connecting.then((session) => session[Symbol.dispose]()).catch(() => {});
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
  using _session = await connectToServer(DUCKDB_TARGET);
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
