import type { DuckDBConnection } from "@duckdb/node-api";
import type { DataStorage, StorageProvider } from "@/lib/types";
import { STORAGE_TIMEOUT } from "@/config";
import { logger } from "@/lib/logger";
import { ident, quote } from "@/lib/database/query";
import { openLocalSession } from "@/lib/federation/duckdb-runtime";
import { joinStoragePath } from "@/lib/data-storage/location";

const STORAGE_EXTENSIONS: Record<StorageProvider, string | null> = {
  s3: "INSTALL httpfs; LOAD httpfs;",
  gcs: "INSTALL httpfs; LOAD httpfs;",
  azure: "INSTALL azure; LOAD azure; SET GLOBAL azure_transport_option_type='curl';",
  local: null,
};

const storageLog = logger.child({ component: "data-storage" });

export function storageSecretName(storage: DataStorage): string {
  return `storage_${storage.id.replaceAll("-", "_")}`;
}

function endpointParts(endpoint: string): [string, boolean | undefined] {
  if (endpoint.startsWith("https://")) return [endpoint.slice(8).replace(/\/+$/, ""), true];
  if (endpoint.startsWith("http://")) return [endpoint.slice(7).replace(/\/+$/, ""), false];
  return [endpoint.replace(/\/+$/, ""), undefined];
}

function s3Parameters(storage: DataStorage): string[] {
  const { options, secret } = storage;
  const parts: string[] = [];
  if (secret.keyId) parts.push(`KEY_ID ${quote(secret.keyId, "duckdb")}`);
  if (secret.secret) parts.push(`SECRET ${quote(secret.secret, "duckdb")}`);
  if (options.region) parts.push(`REGION ${quote(options.region, "duckdb")}`);
  const [endpoint, endpointSsl] = options.endpoint ? endpointParts(options.endpoint) : ["", undefined];
  if (endpoint) parts.push(`ENDPOINT ${quote(endpoint, "duckdb")}`);
  if (options.urlStyle) parts.push(`URL_STYLE ${quote(options.urlStyle, "duckdb")}`);
  const useSsl = options.useSsl ?? endpointSsl;
  if (useSsl !== undefined) parts.push(`USE_SSL ${useSsl}`);
  return parts;
}

export function storageSecretSql(storage: DataStorage): string | null {
  const { provider, secret } = storage;
  let parameters: string[];
  if (provider === "s3") parameters = ["TYPE s3", ...s3Parameters(storage)];
  else if (provider === "gcs") {
    parameters = ["TYPE gcs"];
    if (secret.keyId) parameters.push(`KEY_ID ${quote(secret.keyId, "duckdb")}`);
    if (secret.secret) parameters.push(`SECRET ${quote(secret.secret, "duckdb")}`);
  } else if (provider === "azure") {
    if (!secret.connectionString) return null;
    parameters = ["TYPE azure", `CONNECTION_STRING ${quote(secret.connectionString, "duckdb")}`];
  } else return null;
  parameters.push(`SCOPE ${quote(storage.location, "duckdb")}`);
  return `CREATE OR REPLACE SECRET ${ident(storageSecretName(storage), "duckdb")} (${parameters.join(", ")})`;
}

export async function prepareStorage(db: DuckDBConnection, storage: DataStorage): Promise<void> {
  const extension = STORAGE_EXTENSIONS[storage.provider];
  if (extension) await db.run(extension);
  const secret = storageSecretSql(storage);
  if (secret) await db.run(secret);
}

interface GlobRow {
  file: string;
}

export async function firstStorageFile(storage: DataStorage, signal: AbortSignal): Promise<string | null> {
  using session = await openLocalSession();
  const db = session.conn;
  const root = joinStoragePath(storage, "");
  try {
    await session.bounded(prepareStorage(db, storage), {
      signal,
      message: "Timed out preparing the storage",
      timeout: STORAGE_TIMEOUT,
    });
    const reader = await session.bounded(db.runAndReadAll(`SELECT file FROM glob(${quote(`${root}**`, "duckdb")}) LIMIT 1`), {
      signal,
      message: "Timed out listing files",
      timeout: STORAGE_TIMEOUT,
    });
    const [row] = reader.getRowObjectsJson() as unknown as GlobRow[];
    return row ? row.file.slice(root.length) : null;
  } catch (err) {
    storageLog.warn({ storage: storage.name, err: err instanceof Error ? err.message : String(err) }, "listing storage failed");
    throw err;
  }
}
