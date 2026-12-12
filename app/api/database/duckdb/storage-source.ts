import type { DuckDBConnection } from "@duckdb/node-api";
import type { AbortOptions, ConnectionConfig, DataStorage } from "@/lib/types";
import { storageConnectionFormat } from "@/lib/connection-files";
import { prepareStorage } from "@/lib/data-storage/duckdb";
import { openStorageRange, StorageFileNotFoundError, type RangeReader } from "@/lib/data-storage/range-reader";
import { resolveStorageUrl } from "@/lib/data-storage/store";
import { STORAGE_TIMEOUT_MS } from "@/config";
import { deadlineSignal, withTimeout } from "@/lib/timeout";

export interface FileSource extends AsyncDisposable {
  path: string;
  prepare(session: DuckDBConnection): Promise<void>;
  open(): Promise<RangeReader>;
}

export function isStorageFile(conn: ConnectionConfig): boolean {
  return storageConnectionFormat(conn.host) === "duckdb";
}

async function openSource(storage: DataStorage, url: string, host: string, opts: AbortOptions): Promise<RangeReader> {
  try {
    return await openStorageRange(storage, url, opts);
  } catch (e) {
    if (e instanceof StorageFileNotFoundError) throw new Error(`File not found at ${host}`);
    throw e;
  }
}

export function storageSource(storage: DataStorage, url: string, host: string, opts: AbortOptions): FileSource {
  return {
    path: url,
    prepare: (session) => prepareStorage(session, storage),
    open: () => openSource(storage, url, host, opts),
    async [Symbol.asyncDispose]() {},
  };
}

export async function storageFileSource(conn: ConnectionConfig, opts: AbortOptions): Promise<FileSource> {
  const { storage, url } = await resolveStorageUrl(conn.host);
  return storageSource(storage, url, conn.host, opts);
}

async function readVersion(conn: ConnectionConfig, opts: AbortOptions): Promise<string> {
  const { storage, url } = await resolveStorageUrl(conn.host);
  await using reader = await openSource(storage, url, conn.host, opts);
  return reader.version;
}

export function storageFileVersion(conn: ConnectionConfig, { signal }: AbortOptions): Promise<string> {
  const work = readVersion(conn, { signal: deadlineSignal(signal, STORAGE_TIMEOUT_MS) });
  return withTimeout(work, STORAGE_TIMEOUT_MS, `Timed out checking ${conn.host}`, { signal });
}
