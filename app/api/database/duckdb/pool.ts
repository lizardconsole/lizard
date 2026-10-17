import { DuckDBInstance } from "@duckdb/node-api";
import type { ConnectionConfig } from "@/lib/types";
import { POOL_IDLE_TTL_MS } from "@/config";
import { onColumnOverrideChange, onConnectionChange } from "@/lib/metadata/store";
import { PoolRegistry } from "../pool/registry";
import { attachFileConnection, fileColumnWidgets, loadFileExtensions, widgetSignature } from "./file-tables";

interface LoadedFile {
  instance: DuckDBInstance;
  conn: ConnectionConfig;
  signature: string;
}

const instances = new PoolRegistry<Promise<LoadedFile>>({
  idleMs: POOL_IDLE_TTL_MS,
  dispose: (pending) => void pending.then((loaded) => loaded.instance.closeSync()).catch(() => {}),
});

async function loadAndLock(conn: ConnectionConfig): Promise<LoadedFile> {
  const widgets = await fileColumnWidgets(conn);
  const instance = await DuckDBInstance.create(":memory:");
  try {
    const setup = await instance.connect();
    try {
      await loadFileExtensions(setup, [conn]);
      await attachFileConnection(setup, conn, widgets);
      await setup.run("SET enable_external_access=false");
      await setup.run("SET lock_configuration=true");
    } finally {
      setup.disconnectSync();
    }
    return { instance, conn, signature: widgetSignature(widgets) };
  } catch (e) {
    try {
      instance.closeSync();
    } catch {}
    throw e;
  }
}

function load(conn: ConnectionConfig): Promise<LoadedFile> {
  const pending: Promise<LoadedFile> = loadAndLock(conn).catch((e) => {
    if (instances.get(conn.id) === pending) instances.delete(conn.id);
    throw e;
  });
  instances.set(conn.id, pending);
  return pending;
}

export async function getPooledFileInstance(conn: ConnectionConfig): Promise<DuckDBInstance> {
  const loaded = await (instances.get(conn.id) ?? load(conn));
  return loaded.instance;
}

export async function probeFileConnection(conn: ConnectionConfig): Promise<string | null> {
  try {
    await getPooledFileInstance(conn);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export function closePools(connectionId: string): void {
  instances.delete(connectionId);
}

async function reloadIfWidgetsChanged(connectionId: string): Promise<void> {
  const pending = instances.get(connectionId);
  const loaded = await pending?.catch(() => null);
  if (!pending || !loaded) return;
  if (widgetSignature(await fileColumnWidgets(loaded.conn)) === loaded.signature) return;
  if (instances.get(connectionId) === pending) instances.delete(connectionId);
  const { invalidateCatalog } = await import("@/lib/introspect/catalog");
  invalidateCatalog(connectionId);
}

onConnectionChange(closePools);
onColumnOverrideChange((connectionId) => void reloadIfWidgetsChanged(connectionId).catch(() => {}));
