import type { DuckDBInstance } from "@duckdb/node-api";
import { createLocalInstance } from "@/lib/federation/duckdb-runtime";
import type { AbortOptions, ConnectionConfig } from "@/lib/types";
import { FILE_CACHE_BUILD_TIMEOUT_MS, POOL_IDLE_TTL_MS, STORAGE_TIMEOUT_MS } from "@/config";
import { deadlineSignal, NEVER_ABORTED, withTimeout } from "@/lib/timeout";
import { onColumnOverrideChange, onConnectionChange } from "@/lib/metadata/store";
import { onStorageChange } from "@/lib/data-storage/store";
import { createGlobal } from "@/lib/global";
import { createSingleton, shareTask, type SharedTask } from "@/lib/promise";
import { v7 } from "@/lib/uuid";
import { PoolRegistry } from "../pool/registry";
import { attachFileCache, removeFileCaches, versionedSignature } from "./file-cache";
import { checkStorageFile, fileColumnWidgets, widgetSignature } from "./file-tables";
import { storageFileVersion } from "./storage-source";
import { attachStorageTables, isStorageConnection, lockdownSql, storageReader, usesFileCache } from "./storage-tables";

const storageConnections = createGlobal("duckdb.storage-connections", () => new Set<string>());
const loading = createGlobal("duckdb.file-loading", () => new Map<string, SharedTask<LoadedFile>>());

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

const getLoaded = createSingleton<LoadedFile>(
  new PoolRegistry<Promise<LoadedFile>>({
    idleMs: POOL_IDLE_TTL_MS,
    dispose: (pending) =>
      void pending
        .then((loaded) => {
          loaded.retired = true;
          closeIfIdle(loaded);
        })
        .catch(() => {}),
  }),
);

function loadTimeoutMs(conn: ConnectionConfig): number {
  return usesFileCache(conn) ? FILE_CACHE_BUILD_TIMEOUT_MS : STORAGE_TIMEOUT_MS;
}

async function loadAndLock(conn: ConnectionConfig, { signal }: AbortOptions): Promise<LoadedFile> {
  signal.throwIfAborted();
  const instance = await createLocalInstance();
  try {
    const setup = await instance.connect();
    const interrupt = () => setup.interrupt();
    signal.addEventListener("abort", interrupt);
    try {
      let signature = "";
      if (isStorageConnection(conn)) {
        const access = await attachStorageTables(setup, conn, { signal });
        for (const statement of lockdownSql(access)) await setup.run(statement);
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
      signal.removeEventListener("abort", interrupt);
      setup.disconnectSync();
    }
  } catch (e) {
    try {
      instance.closeSync();
    } catch {}
    throw e;
  }
}

function startLoad(conn: ConnectionConfig, timeoutMs: number): Promise<LoadedFile> {
  const task = shareTask(({ signal }) => loadAndLock(conn, { signal: deadlineSignal(signal, timeoutMs) }));
  loading.set(conn.id, task);
  void task.promise
    .finally(() => {
      if (loading.get(conn.id) === task) loading.delete(conn.id);
    })
    .catch(() => {});
  return getLoaded(conn.id, () => task.promise);
}

function waitForLoad(conn: ConnectionConfig, opts: AbortOptions): Promise<LoadedFile> {
  const timeoutMs = loadTimeoutMs(conn);
  let pending = getLoaded.peek(conn.id);
  if (pending && loading.get(conn.id)?.cancelled) {
    getLoaded.delete(conn.id, pending);
    pending = undefined;
  }
  pending ??= startLoad(conn, timeoutMs);
  const waiting = loading.get(conn.id)?.join(opts) ?? pending;
  return withTimeout(waiting, timeoutMs, `Timed out loading "${conn.name}"`, opts);
}

async function expectedSignature(conn: ConnectionConfig, opts: AbortOptions): Promise<string> {
  const widgets = widgetSignature(await fileColumnWidgets(conn));
  if (!isStorageConnection(conn) || storageReader(conn.host) !== "copy") return widgets;
  return versionedSignature(widgets, await storageFileVersion(conn, opts));
}

export async function acquireFileInstance(conn: ConnectionConfig, opts: AbortOptions): Promise<FileInstanceLease> {
  const signature = await expectedSignature(conn, opts);
  for (;;) {
    opts.signal.throwIfAborted();
    const pending = getLoaded.peek(conn.id);
    const loaded = await waitForLoad(conn, opts);
    if (loaded.retired) continue;
    if (pending && loaded.signature !== signature) {
      getLoaded.delete(conn.id, pending);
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
  const probe = probeStorage(conn, { signal: deadlineSignal(signal, STORAGE_TIMEOUT_MS) });
  void probe
    .finally(async () => {
      closePools(id);
      await removeFileCaches(id);
    })
    .catch(() => {});
  try {
    return await withTimeout(probe, STORAGE_TIMEOUT_MS, `Timed out loading ${host}`, { signal });
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export function closePools(connectionId: string): void {
  getLoaded.delete(connectionId);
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
  const pending = getLoaded.peek(connectionId);
  const loaded = await pending?.catch(() => null);
  if (!pending || !loaded) return;
  if ((await expectedSignature(loaded.conn, { signal: NEVER_ABORTED })) === loaded.signature) return;
  getLoaded.delete(connectionId, pending);
  const { invalidateCatalog } = await import("@/lib/introspect/catalog");
  invalidateCatalog(connectionId);
}

onConnectionChange(closePools);
onStorageChange(() => void closeStorageConnections().catch(() => {}));
onColumnOverrideChange((connectionId) => void reloadIfWidgetsChanged(connectionId).catch(() => {}));
