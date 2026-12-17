import type { DuckDBConnection } from "@duckdb/node-api";
import type { DataStorage, StorageProvider } from "@/lib/types";
import { STORAGE_TIMEOUT_MS } from "@/config";
import { logger } from "@/lib/logger";
import { quoteIdentifier, quoteLiteral } from "@/lib/utils";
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
  if (secret.keyId) parts.push(`KEY_ID ${quoteLiteral(secret.keyId)}`);
  if (secret.secret) parts.push(`SECRET ${quoteLiteral(secret.secret)}`);
  if (options.region) parts.push(`REGION ${quoteLiteral(options.region)}`);
  const [endpoint, endpointSsl] = options.endpoint ? endpointParts(options.endpoint) : ["", undefined];
  if (endpoint) parts.push(`ENDPOINT ${quoteLiteral(endpoint)}`);
  if (options.urlStyle) parts.push(`URL_STYLE ${quoteLiteral(options.urlStyle)}`);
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
    if (secret.keyId) parameters.push(`KEY_ID ${quoteLiteral(secret.keyId)}`);
    if (secret.secret) parameters.push(`SECRET ${quoteLiteral(secret.secret)}`);
  } else if (provider === "azure") {
    if (!secret.connectionString) return null;
    parameters = ["TYPE azure", `CONNECTION_STRING ${quoteLiteral(secret.connectionString)}`];
  } else return null;
  parameters.push(`SCOPE ${quoteLiteral(storage.location)}`);
  return `CREATE OR REPLACE SECRET ${quoteIdentifier(storageSecretName(storage))} (${parameters.join(", ")})`;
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
    await session.bounded(prepareStorage(db, storage), signal, "Timed out preparing the storage", STORAGE_TIMEOUT_MS);
    const reader = await session.bounded(
      db.runAndReadAll(`SELECT file FROM glob(${quoteLiteral(`${root}**`)}) LIMIT 1`),
      signal,
      "Timed out listing files",
      STORAGE_TIMEOUT_MS,
    );
    const [row] = reader.getRowObjectsJson() as unknown as GlobRow[];
    return row ? row.file.slice(root.length) : null;
  } catch (err) {
    session.interrupt();
    storageLog.warn({ storage: storage.name, err: err instanceof Error ? err.message : String(err) }, "listing storage failed");
    throw err;
  }
}
