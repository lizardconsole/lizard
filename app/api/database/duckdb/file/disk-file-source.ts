import { stat } from "node:fs/promises";
import type { DuckDBConnection } from "@duckdb/node-api";
import { FileRangeReader, type RangeReader } from "./range-reader";
import type { FileSource } from "./helpers";

export class DiskFileSource implements FileSource {
  readonly path: string;
  readonly #cleanup: () => Promise<void>;

  constructor(path: string, cleanup: () => Promise<void> = async () => {}) {
    this.path = path;
    this.#cleanup = cleanup;
  }

  async prepare(_session: DuckDBConnection): Promise<void> {}

  open(): Promise<RangeReader> {
    return FileRangeReader.open(this.path);
  }

  async version(): Promise<string> {
    const { size, mtimeMs } = await stat(this.path);
    return `${size}:${mtimeMs}`;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.#cleanup();
  }
}
