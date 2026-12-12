import type { DbEngine, NetworkEngine } from "@/lib/types";
import { storageConnectionFormat, type StorageConnectionFormat } from "@/lib/connection-files";

export const CONNECTION_KIND_IDS = ["postgres", "mysql", "mongo", "delta", "duckdb"] as const satisfies readonly (
  | NetworkEngine
  | StorageConnectionFormat
)[];

export type ConnectionKind = (typeof CONNECTION_KIND_IDS)[number];

export interface ConnectionKindInfo {
  kind: ConnectionKind;
  engine: DbEngine;
  label: string;
  scheme: string;
  example: string;
}

export const CONNECTION_KINDS: ConnectionKindInfo[] = [
  {
    kind: "postgres",
    engine: "postgres",
    label: "PostgreSQL",
    scheme: "postgres://",
    example: "postgres://user:password@host:5432/database?sslmode=require",
  },
  { kind: "mysql", engine: "mysql", label: "MySQL", scheme: "mysql://", example: "mysql://user:password@host:3306/database" },
  { kind: "mongo", engine: "mongo", label: "MongoDB", scheme: "mongodb://", example: "mongodb://user:password@host:27017/database" },
  { kind: "delta", engine: "duckdb", label: "Delta Lake", scheme: "delta://", example: "delta://storage/path" },
  { kind: "duckdb", engine: "duckdb", label: "DuckDB file", scheme: "duckdb://", example: "duckdb://storage/orders.xlsx" },
];

export function connectionKindInfo(kind: ConnectionKind): ConnectionKindInfo {
  return CONNECTION_KINDS.find((info) => info.kind === kind)!;
}

export function connectionKind(engine: DbEngine, host: string): ConnectionKind {
  if (engine !== "duckdb") return engine;
  return storageConnectionFormat(host) ?? "duckdb";
}

export const CONNECTION_URI_HINT = `Not a valid ${CONNECTION_KINDS.map((info) => info.scheme)
  .join(", ")
  .replace(/, ([^,]+)$/, " or $1")} URI`;
