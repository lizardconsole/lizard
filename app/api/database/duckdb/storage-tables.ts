import type { DuckDBConnection } from "@duckdb/node-api";
import { FILE_CONNECTION_SCHEMA, type AbortOptions, type ConnectionConfig } from "@/lib/types";
import {
  CONNECTION_FILE_EXTENSIONS,
  connectionFileExtension,
  storageConnectionFormat,
  type ConnectionFileExtension,
} from "@/lib/connection-files";
import { prepareStorage } from "@/lib/data-storage/duckdb";
import { resolveStorageUrl } from "@/lib/data-storage/store";
import { CrudError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { quoteIdentifier, quoteLiteral } from "@/lib/utils";
import { attachFileCache } from "./file-cache";
import { fileTables } from "./file-tables";
import { storageSource } from "./storage-source";

export type StorageReader = "delta" | "attach" | "view" | "copy";

export interface StorageAccess {
  directories: string[];
  paths: string[];
  signature: string;
}

interface GlobRow {
  file: string;
}

const storageLog = logger.child({ component: "storage-tables" });

const TRANSIENT_ERRORS = [
  "interrupt",
  "timeout",
  "timed out",
  "connection reset",
  "connection refused",
  "could not resolve",
  "http 429",
  "http 500",
  "http 502",
  "http 503",
  "http 504",
];

const DELTA_LOG = "_delta_log";
const DATABASE_EXTENSION = ".duckdb";
const VIEW_EXTENSIONS = new Set<ConnectionFileExtension>(["csv", "tsv", "jsonl", "ndjson", "parquet"]);
const SUPPORTED_FILES = [...CONNECTION_FILE_EXTENSIONS.map((e) => `.${e}`), DATABASE_EXTENSION].join(", ");

export function isStorageConnection(conn: ConnectionConfig): boolean {
  return conn.engine === "duckdb" && storageConnectionFormat(conn.host) !== null;
}

function urlPath(host: string): string {
  return new URL(host).pathname;
}

export function storageReader(host: string): StorageReader {
  const format = storageConnectionFormat(host);
  if (format === "delta") return "delta";
  if (format !== "duckdb") throw new CrudError(`Not a storage connection URL: ${host}`);
  const path = urlPath(host);
  if (path.toLowerCase().endsWith(DATABASE_EXTENSION)) return "attach";
  const extension = connectionFileExtension(path);
  if (!extension) throw new CrudError(`Unsupported file — use ${SUPPORTED_FILES}`);
  const view = VIEW_EXTENSIONS.has(extension);
  if (path.includes("*") && !view) throw new CrudError("Only Parquet, CSV, TSV and JSON Lines files can be matched with *");
  return view ? "view" : "copy";
}

export function usesFileCache(conn: ConnectionConfig): boolean {
  if (conn.engine !== "duckdb") return false;
  return !isStorageConnection(conn) || storageReader(conn.host) === "copy";
}

export async function assertStorageConnection(host: string): Promise<void> {
  storageReader(host);
  await resolveStorageUrl(host);
}

function withSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

function lastSegment(url: string): string {
  return url.split("/").filter(Boolean).at(-1) ?? "data";
}

function globDirectory(url: string): string {
  return url.slice(0, url.lastIndexOf("/", url.indexOf("*")) + 1);
}

async function globFiles(session: DuckDBConnection, pattern: string): Promise<string[]> {
  const reader = await session.runAndReadAll(`SELECT file FROM glob(${quoteLiteral(pattern)}) ORDER BY file`);
  return (reader.getRowObjectsJson() as unknown as GlobRow[]).map((r) => r.file);
}

async function deltaTables(session: DuckDBConnection, root: string): Promise<Map<string, string>> {
  const tables = new Map<string, string>();
  if ((await globFiles(session, `${root}${DELTA_LOG}/*.json`)).length > 0) {
    tables.set(lastSegment(root), root.slice(0, -1));
    return tables;
  }
  for (const file of await globFiles(session, `${root}*/${DELTA_LOG}/*.json`)) {
    if (!file.startsWith(root)) continue;
    const folder = file.slice(root.length).split("/")[0];
    if (folder && !tables.has(folder)) tables.set(folder, `${root}${folder}`);
  }
  return tables;
}

function isTransient(err: unknown): boolean {
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return TRANSIENT_ERRORS.some((marker) => message.includes(marker));
}

async function createViews(
  session: DuckDBConnection,
  conn: ConnectionConfig,
  sources: Map<string, string>,
  { signal }: AbortOptions,
): Promise<void> {
  const catalog = quoteIdentifier(conn.name);
  const schema = quoteIdentifier(FILE_CONNECTION_SCHEMA);
  await session.run(`ATTACH ':memory:' AS ${catalog}`);
  let created = 0;
  let firstError: unknown = null;
  for (const [name, source] of sources) {
    signal.throwIfAborted();
    try {
      await session.run(`CREATE VIEW ${catalog}.${schema}.${quoteIdentifier(name)} AS SELECT * FROM ${source}`);
      created++;
    } catch (err) {
      signal.throwIfAborted();
      if (isTransient(err)) throw err;
      firstError ??= err;
      storageLog.warn(
        { connection: conn.name, table: name, err: err instanceof Error ? err.message : String(err) },
        "skipped unreadable table",
      );
    }
  }
  if (created === 0 && firstError) throw firstError;
}

export async function attachStorageTables(session: DuckDBConnection, conn: ConnectionConfig, opts: AbortOptions): Promise<StorageAccess> {
  const reader = storageReader(conn.host);
  if (reader === "copy") return { directories: [], paths: [], signature: (await attachFileCache(session, conn, opts)).signature };
  const { storage, url } = await resolveStorageUrl(conn.host);
  await prepareStorage(session, storage);
  if (reader === "attach") {
    await session.run(`ATTACH ${quoteLiteral(url)} AS ${quoteIdentifier(conn.name)} (READ_ONLY)`);
    return { directories: [], paths: [url, `${url}.wal`], signature: "" };
  }
  if (reader === "view") {
    const tables = await fileTables(conn, connectionFileExtension(url)!, storageSource(storage, url, conn.host, opts));
    await createViews(session, conn, new Map(tables.map((t) => [t.name, t.source])), opts);
    return url.includes("*")
      ? { directories: [globDirectory(url)], paths: [], signature: "" }
      : { directories: [], paths: [url], signature: "" };
  }
  const root = withSlash(url);
  await session.run("INSTALL delta; LOAD delta;");
  const tables = await deltaTables(session, root);
  if (tables.size === 0) throw new Error(`No Delta tables found at ${conn.host}`);
  await createViews(session, conn, new Map([...tables].map(([name, path]) => [name, `delta_scan(${quoteLiteral(path)})`])), opts);
  return { directories: [root], paths: [], signature: "" };
}

export function lockdownSql({ directories, paths }: StorageAccess): string[] {
  const statements: string[] = [];
  if (directories.length > 0) statements.push(`SET allowed_directories=[${directories.map(quoteLiteral).join(", ")}]`);
  if (paths.length > 0) statements.push(`SET allowed_paths=[${paths.map(quoteLiteral).join(", ")}]`);
  return statements;
}
