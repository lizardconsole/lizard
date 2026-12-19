import { tmpdir } from "node:os";
import type { DuckDBConnection } from "@duckdb/node-api";
import type { RangeReader } from "./range-reader";
import { joinRuntimePath } from "@/lib/resolve-path";
import { v7 } from "@/lib/uuid";

export interface FileSource extends AsyncDisposable {
  path: string;
  prepare(session: DuckDBConnection): Promise<void>;
  open(): Promise<RangeReader>;
  version(): Promise<string>;
}

const NOT_FOUND_MARKERS = ["no files found", "not found", "404", "no such file"];

function isNotFound(err: unknown): boolean {
  if (typeof err === "object" && err !== null && (err as NodeJS.ErrnoException).code === "ENOENT") return true;
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return NOT_FOUND_MARKERS.some((marker) => message.includes(marker));
}

export async function describeErrors<T>(host: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (isNotFound(e)) throw new Error(`File not found at ${host}`);
    throw e;
  }
}

export function tempFilePath(extension: string): string {
  return joinRuntimePath(tmpdir(), `lizard-${v7()}${extension}`);
}
