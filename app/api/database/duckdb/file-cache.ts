import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import type { ConnectionConfig } from "@/lib/types";
import { cacheConfig, keyv } from "@/lib/cache";
import { createGlobal } from "@/lib/global";
import { logger } from "@/lib/logger";
import { NUL, quoteIdentifier, quoteLiteral } from "@/lib/utils";
import { v7 } from "@/lib/uuid";
import { fileColumnWidgets, materializeFile, widgetSignature, type FileColumnWidgets } from "./file-tables";

export interface FileCache {
  path: string;
  signature: string;
}

const CACHE_NAMESPACE = "duckdb";

const builds = createGlobal("duckdb.file-cache.builds", () => new Map<string, Promise<void>>());

function localDir(): string {
  const root = cacheConfig.kind === "file" ? cacheConfig.root : path.join(tmpdir(), "lizard-cache");
  return path.join(root, CACHE_NAMESPACE);
}

function cacheKey(conn: ConnectionConfig, signature: string): string {
  const digest = createHash("sha256").update([conn.host, conn.database, signature].join(NUL)).digest("hex").slice(0, 16);
  return `${CACHE_NAMESPACE}/${conn.id}-${digest}.duckdb`;
}

async function exists(file: string): Promise<boolean> {
  return stat(file).then(
    () => true,
    () => false,
  );
}

async function build(conn: ConnectionConfig, target: string, widgets: FileColumnWidgets): Promise<void> {
  const staging = path.join(path.dirname(target), `.${v7()}.duckdb`);
  try {
    const instance = await DuckDBInstance.create(staging);
    try {
      const session = await instance.connect();
      try {
        await materializeFile(session, conn, widgets);
      } finally {
        session.disconnectSync();
      }
    } finally {
      instance.closeSync();
    }
    await rename(staging, target);
  } finally {
    await rm(staging, { force: true });
    await rm(`${staging}.wal`, { force: true });
  }
}

async function fetchShared(key: string, target: string): Promise<boolean> {
  const cached = await keyv.get<Buffer | Uint8Array>(key);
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

async function fetchOrBuild(conn: ConnectionConfig, key: string, target: string, widgets: FileColumnWidgets): Promise<void> {
  const shared = cacheConfig.kind === "redis";
  await mkdir(path.dirname(target), { recursive: true });
  if (shared && (await fetchShared(key, target).catch(() => false))) return;
  await build(conn, target, widgets);
  if (!shared) return;
  try {
    await keyv.set(key, await readFile(target));
  } catch (err) {
    logger.warn({ err, key }, "failed to share file connection cache");
  }
}

async function removeStaleLocalCaches(conn: ConnectionConfig, keep: string): Promise<void> {
  const dir = localDir();
  const entries = await readdir(dir).catch(() => [] as string[]);
  await Promise.all(
    entries
      .filter((name) => name.startsWith(`${conn.id}-`) && path.join(dir, name) !== keep)
      .map((name) => rm(path.join(dir, name), { force: true })),
  );
}

export async function ensureFileCache(conn: ConnectionConfig): Promise<FileCache> {
  const widgets = await fileColumnWidgets(conn);
  const signature = widgetSignature(widgets);
  const key = cacheKey(conn, signature);
  const target = path.join(localDir(), path.basename(key));
  if (!(await exists(target))) {
    let pending = builds.get(target);
    if (!pending) {
      pending = fetchOrBuild(conn, key, target, widgets).finally(() => builds.delete(target));
      builds.set(target, pending);
    }
    await pending;
    await removeStaleLocalCaches(conn, target);
  }
  return { path: target, signature };
}

export async function attachFileCache(session: DuckDBConnection, conn: ConnectionConfig): Promise<FileCache> {
  const cache = await ensureFileCache(conn);
  await session.run(`ATTACH ${quoteLiteral(cache.path)} AS ${quoteIdentifier(conn.name)} (READ_ONLY)`);
  return cache;
}

export async function removeFileCaches(connectionId: string): Promise<void> {
  const dir = localDir();
  const entries = await readdir(dir).catch(() => [] as string[]);
  await Promise.all(entries.filter((name) => name.startsWith(`${connectionId}-`)).map((name) => rm(path.join(dir, name), { force: true })));
  if (cacheConfig.kind !== "redis") return;
  try {
    await keyv.delete(connectionId);
  } catch (err) {
    logger.warn({ err, connectionId }, "failed to clear shared file connection cache");
  }
}
