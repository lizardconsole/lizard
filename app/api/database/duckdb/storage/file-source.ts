import type { AbortOptions, ConnectionConfig, DataStorage } from "@/lib/types";
import { storageConnectionFormat } from "@/lib/storage-formats";
import { resolveStorageUrl } from "@/lib/data-storage/store";
import { STORAGE_TIMEOUT_MS } from "@/config";
import { deadlineSignal, withTimeout } from "@/lib/timeout";
import type { FileSource } from "../file/helpers";
import { LocalStorageSource } from "./local-storage-source";
import { RemoteStorageSource } from "./remote-storage-source";

export function isStorageFile(conn: ConnectionConfig): boolean {
  return storageConnectionFormat(conn.host) === "duckdb";
}

export function storageSource(storage: DataStorage, url: string, host: string, opts: AbortOptions): FileSource {
  if (storage.provider === "local") return new LocalStorageSource(storage, url, host);
  return new RemoteStorageSource(storage, url, host, opts);
}

export async function storageFileSource(conn: ConnectionConfig, opts: AbortOptions): Promise<FileSource> {
  const { storage, url } = await resolveStorageUrl(conn.host);
  return storageSource(storage, url, conn.host, opts);
}

async function readVersion(conn: ConnectionConfig, opts: AbortOptions): Promise<string> {
  await using source = await storageFileSource(conn, opts);
  return await source.version();
}

export function storageFileVersion(conn: ConnectionConfig, { signal }: AbortOptions): Promise<string> {
  const work = readVersion(conn, { signal: deadlineSignal(signal, STORAGE_TIMEOUT_MS) });
  return withTimeout(work, STORAGE_TIMEOUT_MS, `Timed out checking ${conn.host}`, { signal });
}
