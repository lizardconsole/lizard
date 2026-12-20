import "server-only";
import { range } from "@/lib/utils";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import pg from "pg";
import { Kysely, PostgresDialect, SqliteDialect, sql, type RawBuilder, type SqlBool, type Transaction } from "kysely";
import { METADATA_URL, METADATA_POOL_MAX_SIZE } from "@/config";
import { createGlobal } from "@/lib/global";
import { logger } from "@/lib/logger";
import { limit } from "@/lib/str";
import type { Database as MetadataSchema } from "./schema";
import { txStorage, type AfterCommitCallback, type TxContext } from "./tx-context";

const POSTGRES_IDENTIFIER_MAX_LENGTH = 63;

export type MetaDialect = "sqlite" | "postgres";
export type Param = string | number | bigint | null;
export type Row = Record<string, unknown>;

export interface CountRow {
  n: number;
}

function dialectOf(url: URL): MetaDialect {
  if (url.protocol === "sqlite:") return "sqlite";
  if (url.protocol === "postgres:" || url.protocol === "postgresql:") return "postgres";
  throw new Error(`Unsupported LIZARD_METADATA_URL protocol "${url.protocol}" — use postgres:// or sqlite://`);
}

export const DIALECT: MetaDialect = dialectOf(METADATA_URL);

const SCHEMA_NAME = /^[a-z_][a-z0-9_]*$/;

function validateSchema(schema: string): string {
  if (!SCHEMA_NAME.test(schema)) {
    throw new Error(`Invalid schema "${schema}" in LIZARD_METADATA_URL — use lowercase letters, digits and underscores`);
  }
  return schema;
}

const RAW_SCHEMA = DIALECT === "postgres" ? METADATA_URL.searchParams.get("schema") : null;

export const METADATA_SCHEMA = RAW_SCHEMA ? validateSchema(RAW_SCHEMA) : undefined;

function postgresConnectionString(source: URL): string {
  const url = new URL(source);
  url.searchParams.delete("schema");
  if (METADATA_SCHEMA) {
    url.searchParams.set("options", [url.searchParams.get("options"), `-c search_path=${METADATA_SCHEMA}`].filter(Boolean).join(" "));
  }
  return url.href;
}

const POSTGRES_URL = DIALECT === "postgres" ? postgresConnectionString(METADATA_URL) : null;

const METADATA_SCOPE = DIALECT === "postgres" ? (METADATA_SCHEMA ?? "public") : "sqlite";

export const CACHE_CHANNEL = limit(`lizard_cache_${METADATA_SCOPE}`, POSTGRES_IDENTIFIER_MAX_LENGTH);

function sqlitePath(): string {
  return decodeURIComponent(METADATA_URL.pathname);
}

type Schema = MetadataSchema;
type Executor = Kysely<Schema> | Transaction<Schema>;

const log = logger.child({ component: "metadata-db" });

const INT8_OID = 20;

function createPool(): pg.Pool {
  const getTypeParser = ((oid: number, format?: "text" | "binary") =>
    oid === INT8_OID && format !== "binary"
      ? (v: string) => Number(v)
      : pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser;
  return new pg.Pool({ connectionString: POSTGRES_URL!, max: METADATA_POOL_MAX_SIZE, types: { getTypeParser } });
}

function openSqlite(path: string): Database.Database {
  try {
    mkdirSync(dirname(path), { recursive: true });
    const db = new Database(path);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    return db;
  } catch (err) {
    throw new Error(
      `Cannot open the SQLite metadata database at ${path} — its directory must exist or be creatable, and be writable by this process (LIZARD_METADATA_URL): ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
}

function createMetaDb(): Kysely<Schema> {
  if (DIALECT === "postgres") return new Kysely<Schema>({ dialect: new PostgresDialect({ pool: createPool() }) });
  return new Kysely<Schema>({ dialect: new SqliteDialect({ database: openSqlite(sqlitePath()) }) });
}

export const $metaDB = createGlobal("metadata.db", createMetaDb);

export function db(): Executor {
  const tx = txStorage.getStore();
  return tx?.open ? tx.trx : $metaDB;
}

async function sqliteSnapshot<T>(fn: () => Promise<T>): Promise<T> {
  const path = sqlitePath();
  if (path === ":memory:") return fn();
  const reader = new Kysely<Schema>({
    dialect: new SqliteDialect({ database: new Database(path, { readonly: true, fileMustExist: true }) }),
  });
  try {
    return await reader.transaction().execute(async (trx) => {
      const ctx: TxContext = { trx, open: true, afterCommit: [] };
      try {
        return await txStorage.run(ctx, fn);
      } finally {
        ctx.open = false;
      }
    });
  } finally {
    await reader.destroy();
  }
}

export async function snapshot<T>(fn: () => Promise<T>): Promise<T> {
  if (txStorage.getStore()?.open) return fn();
  if (DIALECT === "sqlite") return sqliteSnapshot(fn);
  return $metaDB
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const ctx: TxContext = { trx, open: true, afterCommit: [] };
      try {
        return await txStorage.run(ctx, fn);
      } finally {
        ctx.open = false;
      }
    });
}

export async function lockKeys(...keys: string[]): Promise<void> {
  if (!txStorage.getStore()?.open) throw new Error("lockKeys must be called inside transaction()");
  if (DIALECT !== "postgres") return;
  for (const key of [...new Set(keys)].sort()) {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${METADATA_SCOPE}:${key}`}, 0))`.execute(db());
  }
}

export function afterCommit(cb: AfterCommitCallback): void {
  const tx = txStorage.getStore();
  if (tx?.open) tx.afterCommit.push(cb);
  else cb();
}

export function placeholders(count: number): string {
  return range(0, count)
    .map(() => "?")
    .join(", ");
}

export const LIKE = DIALECT === "postgres" ? "ILIKE" : "LIKE";

export function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, "\\$&");
}

export function jsonEach(json: string, alias: string): string {
  return DIALECT === "postgres"
    ? `jsonb_array_elements_text(CASE WHEN jsonb_typeof((${json})::jsonb) = 'array' THEN (${json})::jsonb END) AS ${alias}(value)`
    : `json_each(${json}) ${alias}`;
}

export function jsonArrayHasAny(column: string, values: string[]): RawBuilder<SqlBool> {
  if (values.length === 0) return sql<SqlBool>`1 = 0`;
  const ref = sql.ref(column);
  return DIALECT === "postgres"
    ? sql<SqlBool>`${ref}::jsonb ?| ${values}::text[]`
    : sql<SqlBool>`EXISTS (SELECT 1 FROM json_each(${ref}) WHERE value IN (${sql.join(values)}))`;
}

export async function notify(channel: string, payload: string): Promise<void> {
  if (DIALECT !== "postgres") return;
  await sql`SELECT pg_notify(${channel}, ${payload})`.execute($metaDB);
}

export interface ListenOptions {
  onMessage(payload: string): void;
  onReconnect(): void;
}

export async function listen(channel: string, opts: ListenOptions): Promise<void> {
  if (DIALECT !== "postgres") return;
  let current: pg.Client | null = null;

  const retry = (client: pg.Client) => {
    if (client !== current) return;
    current = null;
    client.end().catch(() => {});
    setTimeout(() => {
      connect().then(
        () => opts.onReconnect(),
        (err) => log.warn({ err }, "metadata cache listener reconnect failed"),
      );
    }, 2_000).unref();
  };

  const connect = async () => {
    const client = new pg.Client({ connectionString: POSTGRES_URL! });
    current = client;
    client.on("notification", (msg) => {
      if (msg.channel === channel) opts.onMessage(msg.payload ?? "");
    });
    client.on("error", (err) => {
      log.warn({ err }, "metadata cache listener lost its connection");
      retry(client);
    });
    client.on("end", () => retry(client));
    try {
      await client.connect();
      await client.query(`LISTEN ${channel}`);
    } catch (err) {
      retry(client);
      throw err;
    }
  };

  await connect().catch((err) => log.warn({ err }, "metadata cache listener failed to start, retrying"));
}
