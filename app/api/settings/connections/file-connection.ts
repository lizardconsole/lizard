import { CrudError } from "@/lib/errors";
import { connectionFileExtension } from "@/lib/connection-files";
import { listConnections } from "@/lib/metadata/store";
import { storageDisk } from "@/lib/storage";
import { logger } from "@/lib/logger";
import { v7 } from "@/lib/uuid";

const STORAGE_KEY = /^[a-z0-9]+\/[0-9a-f-]{36}\.[a-z0-9]+$/;

export function assertStorageKeyShape(key: string): void {
  if (!STORAGE_KEY.test(key) || !connectionFileExtension(key)) throw new CrudError("Invalid file reference");
}

export async function assertStoredFile(key: string, expectedExtension?: string | null): Promise<void> {
  assertStorageKeyShape(key);
  if (expectedExtension && connectionFileExtension(key) !== expectedExtension) {
    throw new CrudError("The replacement file must be the same type as the current one");
  }
  if (!(await storageDisk().exists(key))) throw new CrudError("The uploaded file was not found in storage");
}

export async function isStorageKeyInUse(key: string, exceptConnectionId?: string): Promise<boolean> {
  return (await listConnections()).some((c) => c.engine === "duckdb" && c.host === key && c.id !== exceptConnectionId);
}

export async function claimStorageKey(key: string, exceptConnectionId?: string): Promise<string> {
  if (!(await isStorageKeyInUse(key, exceptConnectionId))) return key;
  const extension = connectionFileExtension(key)!;
  const copy = `${extension}/${v7()}.${extension}`;
  await storageDisk().copy(key, copy);
  return copy;
}

export async function deleteStoredFileIfUnused(key: string): Promise<void> {
  try {
    if (!STORAGE_KEY.test(key) || (await isStorageKeyInUse(key))) return;
    await storageDisk().delete(key);
  } catch (err) {
    logger.warn({ err, key }, "failed to delete connection file");
  }
}
