import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import pg from "pg";
import { Kysely, PostgresDialect, SqliteDialect, sql, type Transaction } from "kysely";
import { env, METADATA_URL, METADATA_POOL_MAX } from "@/config";
import { logger } from "@/lib/logger";

export type MetaDialect = "sqlite" | "postgres";

const DEFAULT_SQLITE_PATH = join(/*turbopackIgnore: true*/ process.cwd(), "data", "lizard.sqlite");

function dialectOf(url: string | undefined): MetaDialect {
  if (!url || /^sqlite:\/\//i.test(url)) return "sqlite";
  if (/^postgres(ql)?:\/\//i.test(url)) return "postgres";
  throw new Error(`Unsupported LIZARD_METADATA_URL "${url}" — use postgres:// or sqlite://`);
}

export const DIALECT: MetaDialect = dialectOf(METADATA_URL);

const SCHEMA_NAME = /^[a-z_][a-z0-9_]*$/;

interface PostgresTarget {
  connectionString: string;
  schema: string;
}

function postgresTarget(url: string): PostgresTarget {
  const at = url.indexOf("?");
  const base = at === -1 ? url : url.slice(0, at);
  const params = new URLSearchParams(at === -1 ? "" : url.slice(at + 1));
  const schema = params.get("schema") || "public";
  if (!SCHEMA_NAME.test(schema)) {
    throw new Error(`Invalid schema "${schema}" in LIZARD_METADATA_URL — use lowercase letters, digits and underscores`);
  }
  params.delete("schema");
  params.set("options", [params.get("options"), `-c search_path=${schema}`].filter(Boolean).join(" "));
  return { connectionString: `${base}?${params}`, schema };
}

const POSTGRES = DIALECT === "postgres" ? postgresTarget(METADATA_URL!) : null;

export const METADATA_SCHEMA = POSTGRES?.schema;

export const CACHE_CHANNEL = `lizard_cache_${METADATA_SCHEMA ?? "sqlite"}`.slice(0, 63);

function sqlitePath(url: string | undefined = METADATA_URL): string {
  if (!url) return env("LIZARD_METADATA_PATH") || DEFAULT_SQLITE_PATH;
  return decodeURIComponent(url.replace(/^sqlite:\/\//i, ""));
}

export type Param = string | number | bigint | null;
export type Row = Record<string, unknown>;

type Schema = Record<string, Record<string, unknown>>;
type Executor = Kysely<Schema> | Transaction<Schema>;

interface TxContext {
  trx: Transaction<Schema>;
  open: boolean;
  afterCommit: (() => void)[];
}

interface Shared {
  kysely: Kysely<Schema> | null;
  sqlite: Database.Database | null;
  txStorage: AsyncLocalStorage<TxContext>;
}

const SHARED_KEY = Symbol.for("lizard.metadata.db");
const shared = ((globalThis as Record<symbol, unknown>)[SHARED_KEY] ??= {
  kysely: null,
  sqlite: null,
  txStorage: new AsyncLocalStorage<TxContext>(),
}) as Shared;
const { txStorage } = shared;
const log = logger.child({ component: "metadata-db" });

const INT8_OID = 20;

function createPool(): pg.Pool {
  const getTypeParser = ((oid: number, format?: "text" | "binary") =>
    oid === INT8_OID && format !== "binary"
      ? (v: string) => Number(v)
      : pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser;
  return new pg.Pool({ connectionString: POSTGRES!.connectionString, max: METADATA_POOL_MAX, types: { getTypeParser } });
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

function splitPlaceholders(text: string): string[] {
  const fragments: string[] = [];
  let start = 0;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (text.startsWith(quote, i)) {
        i += quote.length - 1;
        quote = null;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (text.startsWith("--", i)) {
      quote = "\n";
    } else if (text.startsWith("/*", i)) {
      quote = "*/";
    } else if (text.startsWith("$$", i)) {
      quote = "$$";
      i += 1;
    } else if (ch === "?") {
      fragments.push(text.slice(start, i));
      start = i + 1;
    }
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

export async function exec(text: string): Promise<void> {
  if (DIALECT === "sqlite") {
    metaDb();
    shared.sqlite!.exec(text);
    return;
  }
  await sql.raw(text).execute(executor());
}

export async function transaction<T>(fn: () => Promise<T>): Promise<T> {
  if (inTransaction()) return fn();
  const afterCommit: (() => void)[] = [];
  const result = await metaDb()
    .transaction()
    .execute(async (trx) => {
      const ctx: TxContext = { trx, open: true, afterCommit };
      try {
        return await txStorage.run(ctx, fn);
      } finally {
        ctx.open = false;
      }
    });
  for (const cb of afterCommit) cb();
  return result;
}

export async function lockKeys(...keys: string[]): Promise<void> {
  if (!inTransaction()) throw new Error("lockKeys must be called inside transaction()");
  if (DIALECT !== "postgres") return;
  for (const key of [...new Set(keys)].sort()) {
    await statement("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))").get(`${METADATA_SCHEMA}:${key}`);
  }
}

export function afterCommit(cb: () => void): void {
  const tx = txStorage.getStore();
  if (tx?.open) tx.afterCommit.push(cb);
  else cb();
}

export function placeholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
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
    const client = new pg.Client({ connectionString: POSTGRES!.connectionString });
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

  await connect();
}
