import { rm } from "node:fs/promises";
import path from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";
import type { AbortOptions, DataStorage } from "@/lib/types";
import { prepareStorage } from "./helpers";
import { FileRangeReader, type RangeReader } from "../file/range-reader";
import { interruptOnAbort, openLocalSession } from "@/lib/federation/duckdb-runtime";
import { quoteLiteral } from "@/lib/utils";
import { FILE_CACHE_BUILD_TIMEOUT_MS, STORAGE_TIMEOUT_MS } from "@/config";
import { describeErrors, tempFilePath, type FileSource } from "../file/helpers";

interface BlobRow {
  size: bigint;
  last_modified: unknown;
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
  const target = tempFilePath(path.extname(url));
  using session = await openLocalSession();
  using _interrupt = interruptOnAbort(session, signal);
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
  }
}

export class RemoteStorageSource implements FileSource {
  readonly path: string;
  readonly #storage: DataStorage;
  readonly #host: string;
  readonly #opts: AbortOptions;
  readonly #downloads: string[] = [];

  constructor(storage: DataStorage, url: string, host: string, opts: AbortOptions) {
    this.path = url;
    this.#storage = storage;
    this.#host = host;
    this.#opts = opts;
  }

  prepare(session: DuckDBConnection): Promise<void> {
    return prepareStorage(session, this.#storage);
  }

  open(): Promise<RangeReader> {
    return describeErrors(this.#host, async () => {
      const file = await download(this.#storage, this.path, this.#opts);
      this.#downloads.push(file);
      return FileRangeReader.open(file);
    });
  }

  version(): Promise<string> {
    return describeErrors(this.#host, () => remoteVersion(this.#storage, this.path, this.#opts));
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await Promise.all(this.#downloads.map((file) => rm(file, { force: true })));
  }
}
