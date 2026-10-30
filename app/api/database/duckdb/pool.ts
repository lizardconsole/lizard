import type { DuckDBInstance } from "@duckdb/node-api";
import { createLocalInstance } from "@/lib/federation/duckdb-runtime";
import type { ConnectionConfig } from "@/lib/types";
import { POOL_IDLE_TTL_MS } from "@/config";
import { onColumnOverrideChange, onConnectionChange } from "@/lib/metadata/store";
import { createSingleton } from "@/lib/promise";
import { PoolRegistry } from "../pool/registry";
import { attachFileCache } from "./file-cache";
import { fileColumnWidgets, widgetSignature } from "./file-tables";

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

async function loadAndLock(conn: ConnectionConfig): Promise<LoadedFile> {
  const instance = await createLocalInstance();
  try {
    const setup = await instance.connect();
    try {
      const cache = await attachFileCache(setup, conn);
      await setup.run("SET enable_external_access=false");
      await setup.run("SET lock_configuration=true");
      return { instance, conn, signature: cache.signature, leases: 0, retired: false };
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

export async function acquireFileInstance(conn: ConnectionConfig): Promise<FileInstanceLease> {
  const signature = widgetSignature(await fileColumnWidgets(conn));
  for (;;) {
    const pending = getLoaded.peek(conn.id);
    const loaded = await (pending ?? getLoaded(conn.id, () => loadAndLock(conn)));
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

export async function probeFileConnection(conn: ConnectionConfig): Promise<string | null> {
  try {
    using _lease = await acquireFileInstance(conn);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export function closePools(connectionId: string): void {
  getLoaded.delete(connectionId);
}

async function reloadIfWidgetsChanged(connectionId: string): Promise<void> {
  const pending = getLoaded.peek(connectionId);
  const loaded = await pending?.catch(() => null);
  if (!pending || !loaded) return;
  if (widgetSignature(await fileColumnWidgets(loaded.conn)) === loaded.signature) return;
  getLoaded.delete(connectionId, pending);
  const { invalidateCatalog } = await import("@/lib/introspect/catalog");
  invalidateCatalog(connectionId);
}

onConnectionChange(closePools);
onColumnOverrideChange((connectionId) => void reloadIfWidgetsChanged(connectionId).catch(() => {}));
