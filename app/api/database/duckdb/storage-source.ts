import { stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";
import type { AbortOptions, ConnectionConfig, DataStorage } from "@/lib/types";
import { storageConnectionFormat } from "@/lib/connection-files";
import { prepareStorage } from "@/lib/data-storage/duckdb";
import { openFileRange, type RangeReader } from "@/lib/data-storage/range-reader";
import { resolveStorageUrl } from "@/lib/data-storage/store";
import { openLocalSession } from "@/lib/federation/duckdb-runtime";
import { joinRuntimePath } from "@/lib/resolve-path";
import { quoteLiteral } from "@/lib/utils";
import { v7 } from "@/lib/uuid";
import { FILE_CACHE_BUILD_TIMEOUT_MS, STORAGE_TIMEOUT_MS } from "@/config";
import { deadlineSignal, withTimeout } from "@/lib/timeout";

export interface FileSource extends AsyncDisposable {
  path: string;
  prepare(session: DuckDBConnection): Promise<void>;
  open(): Promise<RangeReader>;
  version(): Promise<string>;
}

interface BlobRow {
  size: bigint;
  last_modified: unknown;
}

const NOT_FOUND_MARKERS = ["no files found", "not found", "404", "no such file"];

export function isStorageFile(conn: ConnectionConfig): boolean {
  return storageConnectionFormat(conn.host) === "duckdb";
}

function isNotFound(err: unknown): boolean {
  if (typeof err === "object" && err !== null && (err as NodeJS.ErrnoException).code === "ENOENT") return true;
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return NOT_FOUND_MARKERS.some((marker) => message.includes(marker));
}

async function describeErrors<T>(host: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (isNotFound(e)) throw new Error(`File not found at ${host}`);
    throw e;
  }
}

async function remoteVersion(storage: DataStorage, url: string, { signal }: AbortOptions): Promise<string> {
  using session = await openLocalSession();
  await session.bounded(prepareStorage(session.conn, storage), signal, "Timed out preparing the storage", STORAGE_TIMEOUT_MS);
  const reader = await session.bounded(
    session.conn.runAndReadAll(`SELECT size, last_modified FROM read_blob(${quoteLiteral(url)})`),
    signal,
    "Timed out reading the file",
    STORAGE_TIMEOUT_MS,
  );
  const row = reader.getRowObjectsJS()[0] as BlobRow | undefined;
  if (!row) throw new Error("no files found");
  return `${row.size}:${String(row.last_modified)}`;
}

async function download(storage: DataStorage, url: string, { signal }: AbortOptions): Promise<string> {
  const target = joinRuntimePath(tmpdir(), `lizard-${v7()}${path.extname(url)}`);
  using session = await openLocalSession();
  const onAbort = () => session.interrupt();
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    await session.bounded(prepareStorage(session.conn, storage), signal, "Timed out preparing the storage", STORAGE_TIMEOUT_MS);
    await session.bounded(
      session.conn.run(`COPY (SELECT content FROM read_blob(${quoteLiteral(url)})) TO ${quoteLiteral(target)} (FORMAT blob)`),
      signal,
      "Timed out downloading the file",
      FILE_CACHE_BUILD_TIMEOUT_MS,
    );
    return target;
  } catch (e) {
    await rm(target, { force: true });
    throw e;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

function localSource(storage: DataStorage, url: string, host: string): FileSource {
  return {
    path: url,
    prepare: (session) => prepareStorage(session, storage),
    open: () => describeErrors(host, () => openFileRange(url)),
    version: () =>
      describeErrors(host, async () => {
        const { size, mtimeMs } = await stat(url);
        return `${size}:${mtimeMs}`;
      }),
    async [Symbol.asyncDispose]() {},
  };
}

function remoteSource(storage: DataStorage, url: string, host: string, opts: AbortOptions): FileSource {
  const downloads: string[] = [];
  return {
    path: url,
    prepare: (session) => prepareStorage(session, storage),
    open: () =>
      describeErrors(host, async () => {
        const file = await download(storage, url, opts);
        downloads.push(file);
        return openFileRange(file);
      }),
    version: () => describeErrors(host, () => remoteVersion(storage, url, opts)),
    async [Symbol.asyncDispose]() {
      await Promise.all(downloads.map((file) => rm(file, { force: true })));
    },
  };
}

export function storageSource(storage: DataStorage, url: string, host: string, opts: AbortOptions): FileSource {
  if (storage.provider === "local") return localSource(storage, url, host);
  return remoteSource(storage, url, host, opts);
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
