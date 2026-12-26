import type { DBEngine, NetworkEngine } from "@/lib/types";
import { STORAGE_FORMAT_IDS, STORAGE_FORMATS, storageConnectionFormat, type StorageFormatId } from "@/lib/storage-formats";

const NETWORK_KIND_IDS = ["postgres", "mysql", "mongo"] as const satisfies readonly NetworkEngine[];

export const CONNECTION_KIND_IDS = [...NETWORK_KIND_IDS, ...STORAGE_FORMAT_IDS] as const;

export type ConnectionKind = (typeof NETWORK_KIND_IDS)[number] | StorageFormatId;

export interface ConnectionKindInfo {
  kind: ConnectionKind;
  engine: DBEngine;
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
  ...Object.values(STORAGE_FORMATS).map((format) => ({
    kind: format.id,
    engine: "duckdb" as const,
    label: format.label,
    scheme: `${format.id}://`,
    example: format.example,
  })),
];

export function connectionKindInfo(kind: ConnectionKind): ConnectionKindInfo {
  return CONNECTION_KINDS.find((info) => info.kind === kind)!;
}

export function connectionKind(engine: DBEngine, host: string): ConnectionKind {
  if (engine !== "duckdb") return engine;
  return storageConnectionFormat(host) ?? "duckdb";
}

export const CONNECTION_URI_HINT = `Not a valid ${CONNECTION_KINDS.map((info) => info.scheme)
  .join(", ")
  .replace(/, ([^,]+)$/, " or $1")} URI`;
