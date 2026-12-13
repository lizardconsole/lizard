import { sha256 } from "@/lib/hash";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import type { AbortOptions, ConnectionConfig } from "@/lib/types";
import { cache, cacheConfig, cacheDirectory } from "@/lib/cache";
import { FILE_CACHE_BUILD_TIMEOUT_MS, FILE_CACHE_SHARE_MAX_BYTES } from "@/config";
import { parseFileOptions } from "@/lib/connection-files";
import { createGlobal } from "@/lib/global";
import { logger } from "@/lib/logger";
import { shareTask, type SharedTask } from "@/lib/promise";
import { joinRuntimePath } from "@/lib/resolve-path";
import { deadlineSignal, withTimeout } from "@/lib/timeout";
import { quoteIdentifier, quoteLiteral } from "@/lib/utils";
import { v7 } from "@/lib/uuid";
import { fileColumnWidgets, materializeFile, widgetSignature, type FileColumnWidgets } from "./file-tables";
import { isStorageFile, storageFileVersion } from "./storage-source";

export interface FileCache {
  path: string;
  signature: string;
}

const CACHE_NAMESPACE = "duckdb";
const FILE_CACHE_FORMAT = "2";
const SHARED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const builds = createGlobal("duckdb.file-cache.builds", () => new Map<string, SharedTask<void>>());

function localDir(): string {
  return joinRuntimePath(cacheDirectory, CACHE_NAMESPACE);
}

function latestKey(connectionId: string): string {
  return `${CACHE_NAMESPACE}:latest:${connectionId}`;
}

export function versionedSignature(signature: string, version: string): string {
  return version ? `${signature}\n${version}` : signature;
}

function cacheKey(conn: ConnectionConfig, signature: string, version: string): string {
  const { headerRow } = parseFileOptions(conn.options);
  const digest = sha256(FILE_CACHE_FORMAT, conn.host, conn.database, String(headerRow), signature, version).slice(0, 16);
  return `${CACHE_NAMESPACE}/${conn.id}-${digest}.duckdb`;
}

async function exists(file: string): Promise<boolean> {
  return stat(file).then(
    () => true,
    () => false,
  );
}

async function build(conn: ConnectionConfig, target: string, widgets: FileColumnWidgets, { signal }: AbortOptions): Promise<void> {
  signal.throwIfAborted();
  const staging = joinRuntimePath(path.dirname(target), `.${v7()}.duckdb`);
  try {
    const instance = await DuckDBInstance.create(staging);
    try {
      const session = await instance.connect();
      const interrupt = () => session.interrupt();
      signal.addEventListener("abort", interrupt);
      try {
        await materializeFile(session, conn, widgets, { signal });
      } finally {
        signal.removeEventListener("abort", interrupt);
        session.disconnectSync();
      }
    } finally {
      instance.closeSync();
    }
    signal.throwIfAborted();
    await rename(staging, target);
  } finally {
    await rm(staging, { force: true });
    await rm(`${staging}.wal`, { force: true });
  }
}

async function fetchShared(key: string, target: string): Promise<boolean> {
  const cached = await cache.get<Buffer | Uint8Array>(key);
  if (!cached) return false;
  const staging = `${target}.${v7()}.part`;
  try {
    await writeFile(staging, Buffer.from(cached));
    await rename(staging, target);
  } finally {
    await rm(staging, { force: true });
  }
  return true;
}

async function fetchOrBuild(
  conn: ConnectionConfig,
  key: string,
  target: string,
  widgets: FileColumnWidgets,
  opts: AbortOptions,
): Promise<void> {
  const shared = cacheConfig.kind === "redis";
  await mkdir(path.dirname(target), { recursive: true });
  if (shared && (await fetchShared(key, target).catch(() => false))) return;
  await build(conn, target, widgets, opts);
  if (!shared) return;
  const { size } = await stat(target);
  if (size > FILE_CACHE_SHARE_MAX_BYTES) {
    logger.info({ key, size, max: FILE_CACHE_SHARE_MAX_BYTES }, "file connection cache too large to share; each instance builds its own");
    return;
  }
  try {
    const previous = await cache.get<string>(latestKey(conn.id));
    if (previous && previous !== key) await cache.delete(previous);
    await cache.set(key, await readFile(target), SHARED_TTL_MS);
    await cache.set(latestKey(conn.id), key, SHARED_TTL_MS);
  } catch (err) {
    logger.warn({ err, key }, "failed to share file connection cache");
  }
}

async function removeStaleLocalCaches(conn: ConnectionConfig, keep: string): Promise<void> {
  const dir = localDir();
  const entries = await readdir(dir).catch(() => [] as string[]);
  await Promise.all(
    entries
      .filter((name) => name.startsWith(`${conn.id}-`) && joinRuntimePath(dir, name) !== keep)
      .map((name) => rm(joinRuntimePath(dir, name), { force: true })),
  );
}

function startBuild(conn: ConnectionConfig, key: string, target: string, widgets: FileColumnWidgets): SharedTask<void> {
  const task = shareTask(({ signal }) =>
    fetchOrBuild(conn, key, target, widgets, { signal: deadlineSignal(signal, FILE_CACHE_BUILD_TIMEOUT_MS) }),
  );
  builds.set(target, task);
  void task.promise
    .finally(() => {
      if (builds.get(target) === task) builds.delete(target);
    })
    .catch(() => {});
  return task;
}

export async function ensureFileCache(conn: ConnectionConfig, opts: AbortOptions): Promise<FileCache> {
  const widgets = await fileColumnWidgets(conn);
  const signature = widgetSignature(widgets);
  const version = isStorageFile(conn) ? await storageFileVersion(conn, opts) : "";
  const key = cacheKey(conn, signature, version);
  const target = joinRuntimePath(localDir(), path.basename(key));
  if (!(await exists(target))) {
    const running = builds.get(target);
    const task = running && !running.cancelled ? running : startBuild(conn, key, target, widgets);
    await withTimeout(task.join(opts), FILE_CACHE_BUILD_TIMEOUT_MS, `Timed out building the cache for "${conn.name}"`);
    await removeStaleLocalCaches(conn, target);
  }
  return { path: target, signature: versionedSignature(signature, version) };
}

export async function attachFileCache(session: DuckDBConnection, conn: ConnectionConfig, opts: AbortOptions): Promise<FileCache> {
  const cache = await ensureFileCache(conn, opts);
  await session.run(`ATTACH ${quoteLiteral(cache.path)} AS ${quoteIdentifier(conn.name)} (READ_ONLY)`);
  return cache;
}

export async function removeFileCaches(connectionId: string): Promise<void> {
  const dir = localDir();
  const entries = await readdir(dir).catch(() => [] as string[]);
  await Promise.all(
    entries.filter((name) => name.startsWith(`${connectionId}-`)).map((name) => rm(joinRuntimePath(dir, name), { force: true })),
  );
  if (cacheConfig.kind !== "redis") return;
  try {
    const latest = await cache.get<string>(latestKey(connectionId));
    await cache.deleteMany([...(latest ? [latest] : []), latestKey(connectionId)]);
  } catch (err) {
    logger.warn({ err, connectionId }, "failed to clear shared file connection cache");
  }
}
