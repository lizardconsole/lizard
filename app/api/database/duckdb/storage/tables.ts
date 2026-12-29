import type { DuckDBConnection } from "@duckdb/node-api";
import { FILE_CONNECTION_SCHEMA, type AbortOptions, type ConnectionConfig } from "@/lib/types";
import { LAKE_LAYOUTS, parseFileOptions, type LakeLayout } from "@/lib/connection-files";
import {
  isLakeFormat,
  lakeStorageFormat,
  storageConnectionFormat,
  type LakeStorageFormat,
  type LakeTableFormat,
} from "@/lib/storage-formats";
import { FILE_TYPES, STORAGE_FILE_EXTENSIONS, fileTypeOf, type FileReader, type FileType, type MatchedFileType } from "@/lib/file-types";
import { prepareStorage } from "./helpers";
import { resolveStorageUrl } from "@/lib/data-storage/store";
import { hashKey } from "@tanstack/react-query";
import { cache, cached, type CacheKey } from "@/lib/cache";
import { CATALOG_CACHE_TTL, LAKE_SNAPSHOT_TTL_SECONDS, LAKE_TABLES_CACHE_TTL } from "@/config";
import { CrudError } from "@/lib/errors";
import { invalidateCatalog } from "@/lib/introspect/catalog";
import { logger } from "@/lib/logger";
import { ident, quote } from "@/lib/database/query";
import { attachFileCache } from "../file/cache";
import { fileTables } from "../file/tables";
import { storageSource } from "./file-source";

export type StorageReader = "lake" | FileReader;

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

interface PreparedViewSource extends ViewSource {
  prepare?: string;
  cleanup?: string;
}

type LakeTables = Record<string, ViewSource>;

interface LakeDiscovery {
  root: string;
  tables: LakeTables;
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

const RESERVED_SCHEMAS = ["information_schema", "pg_catalog"];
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
  if (format && isLakeFormat(format)) return "lake";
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
  const reader = await session.runAndReadAll(`SELECT file FROM glob(${quote(pattern, "duckdb")}) ORDER BY file`);
  return (reader.getRowObjectsJson() as unknown as GlobRow[]).map((r) => r.file);
}

function isTempFolder(folder: string): boolean {
  return folder.split("/").some((segment) => /^_?\$/.test(segment));
}

async function tableFolders(session: DuckDBConnection, format: LakeTableFormat, root: string, folders: string): Promise<string[]> {
  const found = new Set<string>();
  for (const file of await globFiles(session, `${root}${folders}${format.logFolder}/${format.logFiles}`)) {
    if (!file.startsWith(root)) continue;
    const relative = file.slice(root.length);
    const end = relative.lastIndexOf(`/${format.logFolder}/`);
    if (end <= 0) continue;
    const folder = relative.slice(0, end);
    if (!isTempFolder(folder)) found.add(folder);
  }
  return [...found].filter((folder) => {
    const segments = folder.split("/");
    return !segments.slice(0, -1).some((_, i) => found.has(segments.slice(0, i + 1).join("/")));
  });
}

function schemaName(segments: string[]): string {
  const name = segments.map((segment) => (segment.endsWith(".db") ? segment.slice(0, -3) : segment)).join("_");
  return RESERVED_SCHEMAS.includes(name.toLowerCase()) ? FILE_CONNECTION_SCHEMA : name;
}

function hiveTable(root: string, folder: string): ViewSource {
  const segments = folder.split("/");
  const name = segments.at(-1) ?? folder;
  const schema = segments.length === 1 ? FILE_CONNECTION_SCHEMA : schemaName(segments.slice(0, -1));
  return { schema, name, source: `${root}${folder}` };
}

function lakeTablesKey(conn: ConnectionConfig, layout: LakeLayout): CacheKey {
  return ["lake-tables", conn.name, layout];
}

export async function invalidateLakeTables(conn: ConnectionConfig): Promise<void> {
  await Promise.all(LAKE_LAYOUTS.map((layout) => cached.invalidate(lakeTablesKey(conn, layout))));
}

function tableKey(table: ViewSource): string {
  return table.schema === FILE_CONNECTION_SCHEMA ? table.name : `${table.schema}.${table.name}`;
}

function uniqueTables(conn: ConnectionConfig, tables: ViewSource[]): LakeTables {
  const seen = new Map<string, ViewSource>();
  for (const table of tables) {
    const key = tableKey(table);
    const existing = seen.get(key);
    if (existing) {
      storageLog.warn(
        { connection: conn.name, schema: table.schema, table: table.name, kept: existing.source, skipped: table.source },
        "skipped table with clashing name",
      );
      continue;
    }
    seen.set(key, table);
  }
  return Object.fromEntries(seen);
}

function flatName(path: string): string {
  return path.split("/").filter(Boolean).join("_");
}

async function lakeTables(
  session: DuckDBConnection,
  conn: ConnectionConfig,
  { label, lake }: LakeStorageFormat,
  root: string,
  base: string,
): Promise<LakeTables> {
  const layout = parseFileOptions(conn.options).layout;
  if ((await globFiles(session, `${root}${lake.logFolder}/${lake.logFiles}`)).length > 0) {
    const name = layout === "hive" ? lastSegment(root) : flatName(base) || lastSegment(root);
    const table = { schema: FILE_CONNECTION_SCHEMA, name, source: root.slice(0, -1) };
    return { [tableKey(table)]: table };
  }
  async function discover(): Promise<LakeDiscovery> {
    const folders = await tableFolders(session, lake, root, layout === "flat" ? "*/" : "**/");
    if (folders.length === 0) throw new Error(`No ${label} tables found at ${conn.host}`);
    const sorted = folders.toSorted((a, b) => a.split("/").length - b.split("/").length);
    const tables =
      layout === "hive"
        ? sorted.map((folder) => hiveTable(root, folder))
        : sorted.map((folder) => ({ schema: FILE_CONNECTION_SCHEMA, name: flatName(folder), source: `${root}${folder}` }));
    return { root, tables: uniqueTables(conn, tables) };
  }
  const key = lakeTablesKey(conn, layout);
  const options = { ttl: LAKE_TABLES_CACHE_TTL };
  const found = await cached(key, discover, options);
  if (found.root === root) return found.tables;
  return (await cached.revalidate(key, discover, options)).tables;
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
  sources: PreparedViewSource[],
  { signal }: AbortOptions,
): Promise<string[]> {
  const catalog = ident(conn.name, "duckdb");
  await session.run(`ATTACH ':memory:' AS ${catalog}`);
  for (const schema of new Set(sources.map((s) => s.schema))) {
    if (schema !== FILE_CONNECTION_SCHEMA) await session.run(`CREATE SCHEMA IF NOT EXISTS ${catalog}.${ident(schema, "duckdb")}`);
  }
  const created: string[] = [];
  let firstError: unknown = null;
  for (const { schema, name, source, prepare, cleanup } of sources) {
    signal.throwIfAborted();
    try {
      if (prepare) await session.run(prepare);
      await session.run(`CREATE VIEW ${catalog}.${ident(schema, "duckdb")}.${ident(name, "duckdb")} AS SELECT * FROM ${source}`);
      created.push(`${schema}.${name}`);
    } catch (err) {
      if (cleanup) await session.run(cleanup).catch(() => {});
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
  if (created.length === 0 && firstError) throw firstError;
  await refreshCatalogOnChange(conn, created);
  return created;
}

async function refreshCatalogOnChange(conn: ConnectionConfig, tables: string[]): Promise<void> {
  const key = hashKey(["storage-tables", conn.id]);
  const current = hashKey(tables.toSorted());
  try {
    const previous = await cache.get<string>(key);
    if (previous === current) return;
    await cache.set(key, current, CATALOG_CACHE_TTL);
    if (previous !== undefined) invalidateCatalog(conn.id);
  } catch (err) {
    storageLog.warn({ connection: conn.name, err }, "table list check failed");
  }
}

export async function attachStorageTables(session: DuckDBConnection, conn: ConnectionConfig, opts: AbortOptions): Promise<StorageAccess> {
  const reader = storageReader(conn.host);
  if (reader === "copy") return { directories: [], paths: [], signature: (await attachFileCache(session, conn, opts)).signature };
  const { storage, path, url } = await resolveStorageUrl(conn.host);
  await prepareStorage(session, storage);
  const lake = lakeStorageFormat(conn.host);
  if (lake) {
    const base = path.replace(/^\/+|\/+$/g, "");
    return attachLakeTables(session, conn, lake, withSlash(url), base, opts);
  }
  const { type } = storageFileType(url);
  if (type.duckdbExtension) await session.run(`INSTALL ${type.duckdbExtension}; LOAD ${type.duckdbExtension};`);
  if (reader === "attach") {
    await session.run(`ATTACH ${quote(url, "duckdb")} AS ${ident(conn.name, "duckdb")} (READ_ONLY)`);
    return { directories: [], paths: [url, ...DATABASE_SIDE_FILES.map((suffix) => `${url}${suffix}`)], signature: "" };
  }
  const tables = await fileTables(conn, type, storageSource(storage, url, conn.host, opts));
  await createViews(
    session,
    conn,
    tables.map((t) => ({ schema: FILE_CONNECTION_SCHEMA, name: t.name, source: t.source })),
    opts,
  );
  if (url.includes("*")) return { directories: [globDirectory(url)], paths: [], signature: "" };
  if (type.lockFolder) return { directories: [url.slice(0, url.lastIndexOf("/") + 1)], paths: [], signature: "" };
  return { directories: [], paths: [url], signature: "" };
}

async function attachLakeTables(
  session: DuckDBConnection,
  conn: ConnectionConfig,
  format: LakeStorageFormat,
  root: string,
  base: string,
  opts: AbortOptions,
): Promise<StorageAccess> {
  const { lake } = format;
  await session.run(`INSTALL ${lake.duckdbExtension}; LOAD ${lake.duckdbExtension};`);
  for (const statement of lake.setup) await session.run(statement);
  const tables = await lakeTables(session, conn, format, root, base);
  const sources = Object.entries(tables).map(([key, t]): PreparedViewSource => {
    if (!lake.attachType) return { ...t, source: `${lake.scan}(${quote(t.source, "duckdb")})` };
    const alias = ident(`${conn.name}__${key}`, "duckdb");
    const options = lake.pinSnapshot ? `TYPE ${lake.attachType}, PIN_SNAPSHOT` : `TYPE ${lake.attachType}`;
    return {
      ...t,
      prepare: `ATTACH ${quote(t.source, "duckdb")} AS ${alias} (${options})`,
      cleanup: `DETACH DATABASE IF EXISTS ${alias}`,
      source: alias,
    };
  });
  await createViews(session, conn, sources, opts);
  return { directories: [root], paths: [], signature: pinnedSnapshotSignature(conn) };
}

export function pinnedSnapshotSignature(conn: ConnectionConfig): string {
  if (!lakeStorageFormat(conn.host)?.lake.pinSnapshot) return "";
  return `pinned-snapshot:${Math.floor(Date.now() / (LAKE_SNAPSHOT_TTL_SECONDS * 1000))}`;
}

export function lockdownSQL({ directories, paths }: StorageAccess): string[] {
  const statements: string[] = [];
  if (directories.length > 0) statements.push(`SET allowed_directories=[${quote(directories, "duckdb")}]`);
  if (paths.length > 0) statements.push(`SET allowed_paths=[${quote(paths, "duckdb")}]`);
  return statements;
}
