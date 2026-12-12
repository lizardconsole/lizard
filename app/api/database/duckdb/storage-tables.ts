import type { DuckDBConnection } from "@duckdb/node-api";
import { FILE_CONNECTION_SCHEMA, type AbortOptions, type ConnectionConfig } from "@/lib/types";
import { storageConnectionFormat } from "@/lib/connection-files";
import {
  FILE_TYPES,
  STORAGE_FILE_EXTENSIONS,
  fileTypeOf,
  type FileReader,
  type FileType,
  type MatchedFileType,
} from "@/lib/file-types";
import { prepareStorage } from "@/lib/data-storage/duckdb";
import { resolveStorageUrl } from "@/lib/data-storage/store";
import { CrudError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { quoteIdentifier, quoteLiteral } from "@/lib/utils";
import { attachFileCache } from "./file-cache";
import { fileTables } from "./file-tables";
import { storageSource } from "./storage-source";

export type StorageReader = "delta" | FileReader;

export interface StorageAccess {
  directories: string[];
  paths: string[];
  signature: string;
}

interface GlobRow {
  file: string;
}

interface ViewSource {
  schema: string;
  name: string;
  source: string;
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
const DATABASE_SIDE_FILES = [".wal", "-wal", "-shm", "-journal"];
const GLOB_TYPES = FILE_TYPES.filter((type: FileType) => type.glob)
  .map((type) => type.label)
  .join(", ");

export function isStorageConnection(conn: ConnectionConfig): boolean {
  return conn.engine === "duckdb" && storageConnectionFormat(conn.host) !== null;
}

function urlPath(host: string): string {
  return new URL(host).pathname;
}

function storageFileType(path: string): MatchedFileType {
  const match = fileTypeOf(path);
  if (!match) throw new CrudError(`Unsupported file — use ${STORAGE_FILE_EXTENSIONS.join(", ")}`);
  return match;
}

function fileReader({ type, compressed }: MatchedFileType): FileReader {
  return compressed ? "view" : type.reader;
}

export function storageReader(host: string): StorageReader {
  const format = storageConnectionFormat(host);
  if (format === "delta") return "delta";
  if (format !== "duckdb") throw new CrudError(`Not a storage connection URL: ${host}`);
  const path = urlPath(host);
  const match = storageFileType(path);
  if (path.includes("*") && !match.type.glob) throw new CrudError(`Only ${GLOB_TYPES} files can be matched with *`);
  return fileReader(match);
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

async function deltaFolders(session: DuckDBConnection, root: string, depth: number): Promise<string[]> {
  const folders = new Set<string>();
  for (const file of await globFiles(session, `${root}${"*/".repeat(depth)}${DELTA_LOG}/*.json`)) {
    if (!file.startsWith(root)) continue;
    const relative = file.slice(root.length);
    folders.add(relative.slice(0, relative.indexOf(`/${DELTA_LOG}/`)));
  }
  return [...folders];
}

function schemaName(folder: string): string {
  return folder.endsWith(".db") ? folder.slice(0, -3) : folder;
}

async function deltaTables(session: DuckDBConnection, root: string): Promise<ViewSource[]> {
  if ((await globFiles(session, `${root}${DELTA_LOG}/*.json`)).length > 0) {
    return [{ schema: FILE_CONNECTION_SCHEMA, name: lastSegment(root), source: root.slice(0, -1) }];
  }
  const tables: ViewSource[] = (await deltaFolders(session, root, 1)).map((folder) => ({
    schema: FILE_CONNECTION_SCHEMA,
    name: folder,
    source: `${root}${folder}`,
  }));
  const topLevel = new Set(tables.map((t) => t.name));
  for (const folder of await deltaFolders(session, root, 2)) {
    const [parent, name] = folder.split("/") as [string, string];
    if (topLevel.has(parent)) continue;
    tables.push({ schema: schemaName(parent), name, source: `${root}${folder}` });
  }
  const seen = new Set<string>();
  return tables.filter((t) => {
    const key = `${t.schema}.${t.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isTransient(err: unknown): boolean {
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return TRANSIENT_ERRORS.some((marker) => message.includes(marker));
}

function isNoMatch(err: unknown): boolean {
  return (err instanceof Error ? err.message : String(err)).includes("No files found that match the pattern");
}

async function createViews(
  session: DuckDBConnection,
  conn: ConnectionConfig,
  sources: ViewSource[],
  { signal }: AbortOptions,
): Promise<void> {
  const catalog = quoteIdentifier(conn.name);
  await session.run(`ATTACH ':memory:' AS ${catalog}`);
  for (const schema of new Set(sources.map((s) => s.schema))) {
    if (schema !== FILE_CONNECTION_SCHEMA) await session.run(`CREATE SCHEMA ${catalog}.${quoteIdentifier(schema)}`);
  }
  let created = 0;
  let firstError: unknown = null;
  for (const { schema, name, source } of sources) {
    signal.throwIfAborted();
    try {
      await session.run(`CREATE VIEW ${catalog}.${quoteIdentifier(schema)}.${quoteIdentifier(name)} AS SELECT * FROM ${source}`);
      created++;
    } catch (err) {
      signal.throwIfAborted();
      if (isTransient(err)) throw err;
      if (source.includes("*") && isNoMatch(err)) continue;
      firstError ??= err;
      storageLog.warn(
        { connection: conn.name, schema, table: name, err: err instanceof Error ? err.message : String(err) },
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
  if (reader !== "delta") {
    const { type } = storageFileType(url);
    if (type.duckdbExtension) await session.run(`INSTALL ${type.duckdbExtension}; LOAD ${type.duckdbExtension};`);
    if (reader === "attach") {
      await session.run(`ATTACH ${quoteLiteral(url)} AS ${quoteIdentifier(conn.name)} (READ_ONLY)`);
      return { directories: [], paths: [url, ...DATABASE_SIDE_FILES.map((suffix) => `${url}${suffix}`)], signature: "" };
    }
    const tables = await fileTables(conn, type, storageSource(storage, url, conn.host, opts));
    await createViews(session, conn, tables.map((t) => ({ schema: FILE_CONNECTION_SCHEMA, name: t.name, source: t.source })), opts);
    if (url.includes("*")) return { directories: [globDirectory(url)], paths: [], signature: "" };
    if (type.lockFolder) return { directories: [url.slice(0, url.lastIndexOf("/") + 1)], paths: [], signature: "" };
    return { directories: [], paths: [url], signature: "" };
  }
  const root = withSlash(url);
  await session.run("INSTALL delta; LOAD delta;");
  const tables = await deltaTables(session, root);
  if (tables.length === 0) throw new Error(`No Delta tables found at ${conn.host}`);
  await createViews(session, conn, tables.map((t) => ({ ...t, source: `delta_scan(${quoteLiteral(t.source)})` })), opts);
  return { directories: [root], paths: [], signature: "" };
}

export function lockdownSql({ directories, paths }: StorageAccess): string[] {
  const statements: string[] = [];
  if (directories.length > 0) statements.push(`SET allowed_directories=[${directories.map(quoteLiteral).join(", ")}]`);
  if (paths.length > 0) statements.push(`SET allowed_paths=[${paths.map(quoteLiteral).join(", ")}]`);
  return statements;
}
