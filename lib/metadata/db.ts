import { range } from "@/lib/utils";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import pg from "pg";
import { Kysely, PostgresDialect, SqliteDialect, sql, type Transaction } from "kysely";
import { METADATA_URL, METADATA_POOL_MAX } from "@/config";
import { createGlobal } from "@/lib/global";
import { logger } from "@/lib/logger";
import { limit } from "@/lib/str";

const POSTGRES_IDENTIFIER_MAX_LENGTH = 63;

export type MetaDialect = "sqlite" | "postgres";
export type Param = string | number | bigint | null;
export type Row = Record<string, unknown>;

export interface CountRow {
  n: number;
}

function parseMetadataUrl(raw: string): URL {
  try {
    return new URL(raw);
  } catch (err) {
    throw new Error("Invalid LIZARD_METADATA_URL — percent-encode special characters (@ # / ?) in the username and password", {
      cause: err,
    });
  }
}

function dialectOf(url: URL): MetaDialect {
  if (url.protocol === "sqlite:") return "sqlite";
  if (url.protocol === "postgres:" || url.protocol === "postgresql:") return "postgres";
  throw new Error(`Unsupported LIZARD_METADATA_URL protocol "${url.protocol}" — use postgres:// or sqlite://`);
}

const METADATA = parseMetadataUrl(METADATA_URL);

export const DIALECT: MetaDialect = dialectOf(METADATA);

const SCHEMA_NAME = /^[a-z_][a-z0-9_]*$/;

function parseSchema(schema: string): string {
  if (!SCHEMA_NAME.test(schema)) {
    throw new Error(`Invalid schema "${schema}" in LIZARD_METADATA_URL — use lowercase letters, digits and underscores`);
  }
  return schema;
}

const RAW_SCHEMA = DIALECT === "postgres" ? METADATA.searchParams.get("schema") : null;

export const METADATA_SCHEMA = RAW_SCHEMA ? parseSchema(RAW_SCHEMA) : undefined;

function postgresConnectionString(source: URL): string {
  const url = new URL(source);
  url.searchParams.delete("schema");
  if (METADATA_SCHEMA) {
    url.searchParams.set("options", [url.searchParams.get("options"), `-c search_path=${METADATA_SCHEMA}`].filter(Boolean).join(" "));
  }
  return url.href;
}

const POSTGRES_URL = DIALECT === "postgres" ? postgresConnectionString(METADATA) : null;

const METADATA_SCOPE = DIALECT === "postgres" ? (METADATA_SCHEMA ?? "public") : "sqlite";

export const CACHE_CHANNEL = limit(`lizard_cache_${METADATA_SCOPE}`, POSTGRES_IDENTIFIER_MAX_LENGTH);

function sqlitePath(url: URL = METADATA): string {
  return decodeURIComponent(url.host + url.pathname);
}

type Schema = Record<string, Record<string, unknown>>;
type Executor = Kysely<Schema> | Transaction<Schema>;
type AfterCommitCallback = () => void;

interface TxContext {
  trx: Transaction<Schema>;
  open: boolean;
  afterCommit: AfterCommitCallback[];
}

interface Shared {
  kysely: Kysely<Schema> | null;
  sqlite: Database.Database | null;
  txStorage: AsyncLocalStorage<TxContext>;
}

const shared = createGlobal<Shared>("metadata.db", () => ({
  kysely: null,
  sqlite: null,
  txStorage: new AsyncLocalStorage<TxContext>(),
}));
const { txStorage } = shared;
const log = logger.child({ component: "metadata-db" });

const INT8_OID = 20;

function createPool(): pg.Pool {
  const getTypeParser = ((oid: number, format?: "text" | "binary") =>
    oid === INT8_OID && format !== "binary"
      ? (v: string) => Number(v)
      : pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser;
  return new pg.Pool({ connectionString: POSTGRES_URL!, max: METADATA_POOL_MAX, types: { getTypeParser } });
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

export function metaDb(): Kysely<Schema> {
  if (shared.kysely) return shared.kysely;
  if (DIALECT === "postgres") {
    shared.kysely = new Kysely<Schema>({ dialect: new PostgresDialect({ pool: createPool() }) });
  } else {
    shared.sqlite = openSqlite(sqlitePath());
    shared.kysely = new Kysely<Schema>({ dialect: new SqliteDialect({ database: shared.sqlite }) });
  }
  return shared.kysely;
}

export async function closeMetaDb(): Promise<void> {
  const db = shared.kysely;
  shared.kysely = null;
  shared.sqlite = null;
  await db?.destroy();
}

function executor(): Executor {
  const tx = txStorage.getStore();
  return tx?.open ? tx.trx : metaDb();
}

export function outsideTransaction<T>(fn: () => Promise<T>): Promise<T> {
  return txStorage.exit(fn);
}

export function inTransaction(): boolean {
  return !!txStorage.getStore()?.open;
}

interface QuotedSpan {
  opener: string;
  closer: string;
}

const QUOTED_SPANS: QuotedSpan[] = [
  { opener: "'", closer: "'" },
  { opener: '"', closer: '"' },
  { opener: "--", closer: "\n" },
  { opener: "/*", closer: "*/" },
  { opener: "$$", closer: "$$" },
];

function splitPlaceholders(text: string): string[] {
  const fragments: string[] = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const span = QUOTED_SPANS.find(({ opener }) => text.startsWith(opener, i));
    if (span) {
      const end = text.indexOf(span.closer, i + span.opener.length);
      if (end === -1) break;
      i = end + span.closer.length;
      continue;
    }
    if (text[i] === "?") {
      fragments.push(text.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  fragments.push(text.slice(start));
  return fragments;
}

function compile(text: string, params: Param[]) {
  const fragments = splitPlaceholders(text);
  if (fragments.length !== params.length + 1) {
    throw new Error(`Metadata query expects ${fragments.length - 1} parameters but got ${params.length}: ${text}`);
  }
  return sql<Row>(Object.assign(fragments, { raw: fragments }), ...params);
}

export interface RunResult {
  changes: number;
}

export interface Statement {
  get<T = Row>(...params: Param[]): Promise<T | undefined>;
  all<T = Row>(...params: Param[]): Promise<T[]>;
  run(...params: Param[]): Promise<RunResult>;
}

export function statement(text: string): Statement {
  return {
    async get<T = Row>(...params: Param[]) {
      const { rows } = await compile(text, params).execute(executor());
      return rows[0] as T | undefined;
    },
    async all<T = Row>(...params: Param[]) {
      const { rows } = await compile(text, params).execute(executor());
      return rows as T[];
    },
    async run(...params: Param[]) {
      const result = await compile(text, params).execute(executor());
      return { changes: Number(result.numAffectedRows ?? 0) };
    },
  };
}

function runAfterCommit(callbacks: AfterCommitCallback[]): void {
  for (const callback of callbacks) {
    try {
      callback();
    } catch (err) {
      log.error({ err }, "metadata afterCommit callback failed");
    }
  }
}

export async function transaction<T>(fn: () => Promise<T>): Promise<T> {
  if (inTransaction()) return fn();
  const commitCallbacks: AfterCommitCallback[] = [];
  const result = await metaDb()
    .transaction()
    .execute(async (trx) => {
      const ctx: TxContext = { trx, open: true, afterCommit: commitCallbacks };
      try {
        return await txStorage.run(ctx, fn);
      } finally {
        ctx.open = false;
      }
    });
  runAfterCommit(commitCallbacks);
  return result;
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
  if (inTransaction()) return fn();
  if (DIALECT === "sqlite") return sqliteSnapshot(fn);
  return metaDb()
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
  if (!inTransaction()) throw new Error("lockKeys must be called inside transaction()");
  if (DIALECT !== "postgres") return;
  for (const key of [...new Set(keys)].sort()) {
    await statement("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))").get(`${METADATA_SCOPE}:${key}`);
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

export function jsonEach(json: string, alias: string): string {
  return DIALECT === "postgres"
    ? `jsonb_array_elements_text(CASE WHEN jsonb_typeof((${json})::jsonb) = 'array' THEN (${json})::jsonb END) AS ${alias}(value)`
    : `json_each(${json}) ${alias}`;
}

export async function notify(channel: string, payload: string): Promise<void> {
  if (DIALECT !== "postgres") return;
  await sql`SELECT pg_notify(${channel}, ${payload})`.execute(metaDb());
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
