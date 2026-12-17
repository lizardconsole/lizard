import type { DuckDBConnection } from "@duckdb/node-api";
import type { DataStorage } from "@/lib/types";
import { prepareStorage } from "./helpers";
import type { RangeReader } from "../file/range-reader";
import { DiskFileSource } from "../file/disk-file-source";
import { describeErrors } from "../file/helpers";

export class LocalStorageSource extends DiskFileSource {
  readonly #storage: DataStorage;
  readonly #host: string;

  constructor(storage: DataStorage, url: string, host: string) {
    super(url);
    this.#storage = storage;
    this.#host = host;
  }

  override prepare(session: DuckDBConnection): Promise<void> {
    return prepareStorage(session, this.#storage);
  }

  override open(): Promise<RangeReader> {
    return describeErrors(this.#host, () => super.open());
  }

  override version(): Promise<string> {
    return describeErrors(this.#host, () => super.version());
  }
}
