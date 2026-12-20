import type { DuckDBInstance } from "@duckdb/node-api";
import { createLocalInstance, interruptOnAbort } from "@/lib/federation/duckdb-runtime";
import type { AbortOptions, ConnectionConfig } from "@/lib/types";
import { DUCKDB_MAX_INSTANCES, FILE_CACHE_BUILD_TIMEOUT, POOL_IDLE_TTL, STORAGE_TIMEOUT } from "@/config";
import { deadlineSignal, NEVER_ABORTED, withTimeout } from "@/lib/timeout";
import { onColumnOverrideChange, onConnectionChange } from "@/lib/metadata/store";
import { onStorageChange } from "@/lib/data-storage/store";
import { createGlobal } from "@/lib/global";
import { shareTask, type SharedTask } from "@/lib/promise";
import { v7 } from "@/lib/uuid";
import { disposable } from "@/lib/utils";
import { PoolRegistry } from "../pool/registry";
import { attachFileCache, removeFileCaches, versionedSignature } from "./file/cache";
import { checkStorageFile, fileColumnWidgets, widgetSignature } from "./file/tables";
import { storageFileVersion } from "./storage/file-source";
import {
  attachStorageTables,
  isStorageConnection,
  pinnedSnapshotSignature,
  lockdownSQL,
  storageReader,
  usesFileCache,
} from "./storage/tables";

const storageConnections = createGlobal("duckdb.storage-connections", () => new Set<string>());

interface LoadedFile {
  instance: DuckDBInstance;
  conn: ConnectionConfig;
  signature: string;
  leases: number;
  retired: boolean;
}

export interface FileInstanceLease extends Disposable {
  instance: DuckDBInstance;
  release(): void;
}

function closeIfIdle(loaded: LoadedFile): void {
  if (!loaded.retired || loaded.leases > 0) return;
  try {
    loaded.instance.closeSync();
  } catch {}
}

function retire(loaded: LoadedFile): void {
  loaded.retired = true;
  closeIfIdle(loaded);
}

function loadTimeout(conn: ConnectionConfig): number {
  return usesFileCache(conn) ? FILE_CACHE_BUILD_TIMEOUT : STORAGE_TIMEOUT;
}

async function loadAndLock(conn: ConnectionConfig, { signal }: AbortOptions): Promise<LoadedFile> {
  signal.throwIfAborted();
  const instance = await createLocalInstance();
  try {
    const setup = await instance.connect();
    try {
      using _interrupt = interruptOnAbort(setup, signal);
      let signature = "";
      if (isStorageConnection(conn)) {
        const access = await attachStorageTables(setup, conn, { signal });
        for (const statement of lockdownSQL(access)) await setup.run(statement);
        signature = access.signature;
        storageConnections.add(conn.id);
      } else {
        signature = (await attachFileCache(setup, conn, { signal })).signature;
      }
      await setup.run("SET enable_external_access=false");
      await setup.run("SET lock_configuration=true");
      signal.throwIfAborted();
      return { instance, conn, signature, leases: 0, retired: false };
    } finally {
      setup.disconnectSync();
    }
  } catch (e) {
    try {
      instance.closeSync();
    } catch {}
    throw e;
  }
}

function createLoadedFile(conn: ConnectionConfig): SharedTask<LoadedFile> & AsyncDisposable {
  const task = shareTask(({ signal }) => loadAndLock(conn, { signal: deadlineSignal(signal, loadTimeout(conn)) }));
  return disposable(task, () => task.promise.then(retire));
}

const loadedFiles = new PoolRegistry(createLoadedFile, {
  name: "duckdb",
  idleMs: POOL_IDLE_TTL,
  maxSize: DUCKDB_MAX_INSTANCES,
  key: (conn: ConnectionConfig) => [conn.id],
  settled: (task) => task.promise,
});

function waitForLoad(conn: ConnectionConfig, opts: AbortOptions): Promise<LoadedFile> {
  const cancelled = loadedFiles.get([conn.id]);
  if (cancelled?.cancelled) loadedFiles.delete([conn.id], cancelled);
  const task = loadedFiles.acquire(conn);
  return withTimeout(task.join(opts), loadTimeout(conn), `Timed out loading "${conn.name}"`, opts);
}

async function expectedSignature(conn: ConnectionConfig, opts: AbortOptions): Promise<string> {
  if (isStorageConnection(conn) && storageReader(conn.host) === "lake") return pinnedSnapshotSignature(conn);
  const widgets = widgetSignature(await fileColumnWidgets(conn));
  if (!isStorageConnection(conn) || storageReader(conn.host) !== "copy") return widgets;
  return versionedSignature(widgets, await storageFileVersion(conn, opts));
}

export async function acquireFileInstance(conn: ConnectionConfig, opts: AbortOptions): Promise<FileInstanceLease> {
  const signature = await expectedSignature(conn, opts);
  for (;;) {
    opts.signal.throwIfAborted();
    const existing = loadedFiles.get([conn.id]);
    const loaded = await waitForLoad(conn, opts);
    if (loaded.retired) continue;
    if (existing && loaded.signature !== signature) {
      loadedFiles.delete([conn.id], existing);
      const { invalidateCatalog } = await import("@/lib/introspect/catalog");
      invalidateCatalog(conn.id);
      continue;
    }
    loaded.leases++;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      loaded.leases--;
      closeIfIdle(loaded);
    };
    return { instance: loaded.instance, release, [Symbol.dispose]: release };
  }
}

export async function probeFileConnection(conn: ConnectionConfig, opts: AbortOptions): Promise<string | null> {
  try {
    using _lease = await acquireFileInstance(conn, opts);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

async function probeStorage(conn: ConnectionConfig, opts: AbortOptions): Promise<string | null> {
  if (storageReader(conn.host) !== "copy") return probeFileConnection(conn, opts);
  try {
    await checkStorageFile(conn, opts);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export interface StorageProbe {
  host: string;
  database: string;
  options: string | null;
}

export async function probeStorageConnection({ host, database, options }: StorageProbe, { signal }: AbortOptions): Promise<string | null> {
  const id = `test-${v7()}`;
  const conn: ConnectionConfig = {
    id,
    name: "test",
    label: "",
    engine: "duckdb",
    host,
    port: 0,
    database,
    readUser: "",
    readPassword: "",
    writeUser: null,
    writePassword: null,
    ssl: false,
    allowedSchemas: null,
    options,
    disabled: false,
    readOnly: true,
    tags: [],
    description: null,
    createdAt: "",
  };
  const probe = probeStorage(conn, { signal: deadlineSignal(signal, STORAGE_TIMEOUT) });
  void probe
    .finally(async () => {
      closePools(id);
      await removeFileCaches(id);
    })
    .catch(() => {});
  try {
    return await withTimeout(probe, STORAGE_TIMEOUT, `Timed out loading ${host}`, { signal });
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export function closePools(connectionId: string): void {
  loadedFiles.delete([connectionId]);
  storageConnections.delete(connectionId);
}

async function closeStorageConnections(): Promise<void> {
  const ids = [...storageConnections];
  if (ids.length === 0) return;
  const { invalidateCatalog } = await import("@/lib/introspect/catalog");
  for (const id of ids) {
    closePools(id);
    invalidateCatalog(id);
  }
}

async function reloadIfWidgetsChanged(connectionId: string): Promise<void> {
  const task = loadedFiles.get([connectionId]);
  const loaded = await task?.promise.catch(() => null);
  if (!task || !loaded) return;
  if ((await expectedSignature(loaded.conn, { signal: NEVER_ABORTED })) === loaded.signature) return;
  loadedFiles.delete([connectionId], task);
  const { invalidateCatalog } = await import("@/lib/introspect/catalog");
  invalidateCatalog(connectionId);
}

onConnectionChange(closePools);
onStorageChange(() => void closeStorageConnections().catch(() => {}));
onColumnOverrideChange((connectionId) => void reloadIfWidgetsChanged(connectionId).catch(() => {}));
