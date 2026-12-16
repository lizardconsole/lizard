import type { DataStorage, StorageOptions, StorageProvider, StorageSecret, StorageSummary } from "@/lib/types";
import { bus } from "@/lib/bus";
import { decrypt, encrypt } from "@/lib/crypto";
import { CrudError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { memo } from "@/lib/metadata/cache";
import { afterCommit, statement, type Row } from "@/lib/metadata/db";
import { transaction } from "@/lib/metadata/transaction";
import { v7 } from "@/lib/uuid";
import { storageConnectionFormat } from "@/lib/storage-formats";
import { joinStoragePath, normalizeLocation, parseStorageUrl } from "./location";
import { isAccountLocation } from "./location-rules";

export interface StorageInput {
  name: string;
  label?: string | null | undefined;
  provider: StorageProvider;
  location: string;
  options?: StorageOptions | undefined;
  secret?: StorageSecret | undefined;
}

export type StoragePatch = { [K in keyof StorageInput]?: StorageInput[K] | undefined };

const STORAGE_CHANGE_CHANNEL = "storage-change";

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || !value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function rowToStorage(r: Row): DataStorage {
  return {
    id: r.id as string,
    name: r.name as string,
    label: (r.label as string | null) ?? null,
    provider: r.provider as StorageProvider,
    location: r.location as string,
    options: parseJson<StorageOptions>(r.options, {}),
    secret: parseJson<StorageSecret>(decrypt(r.secret as string | null), {}),
    createdAt: r.created_at as string,
  };
}

function cleanSecret(secret: StorageSecret): StorageSecret {
  return Object.fromEntries(Object.entries(secret).filter(([, v]) => typeof v === "string" && v !== "")) as StorageSecret;
}

function encodeSecret(secret: StorageSecret): string | null {
  const cleaned = cleanSecret(secret);
  return Object.keys(cleaned).length > 0 ? encrypt(JSON.stringify(cleaned)) : null;
}

function encodeOptions(options: StorageOptions): string | null {
  const cleaned = Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined && v !== ""));
  return Object.keys(cleaned).length > 0 ? JSON.stringify(cleaned) : null;
}

export function summarizeStorage({ secret, ...storage }: DataStorage): StorageSummary {
  return { ...storage, keyId: secret.keyId ?? null, hasSecret: !!(secret.secret || secret.connectionString) };
}

export const listStorages = memo<Promise<DataStorage[]>>(async () => {
  const rows = await statement("SELECT * FROM storages ORDER BY name").all();
  return rows.map(rowToStorage);
});

export const getStorage = memo<Promise<DataStorage | null>, [string]>(async (idOrName) => {
  const row = await statement("SELECT * FROM storages WHERE id = ? OR name = ? ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1").get(
    idOrName,
    idOrName,
    idOrName,
  );
  return row ? rowToStorage(row) : null;
});

export interface ResolvedStorageUrl {
  storage: DataStorage;
  path: string;
  url: string;
}

export async function resolveStorageUrl(url: string): Promise<ResolvedStorageUrl> {
  const { scheme, storage: name, path } = parseStorageUrl(url);
  const storage = await getStorage(name);
  if (!storage || storage.name !== name) throw new CrudError(`Storage "${name}" not found`, 404);
  if (isAccountLocation(storage.location) && path === "") {
    throw new CrudError(`Storage "${name}" covers a whole account, so the URL must name a bucket or container, like ${scheme}://${name}/my-container/`);
  }
  return { storage, path, url: joinStoragePath(storage, path) };
}

export function onStorageChange(listener: (storageId: string) => void): void {
  bus.addEventListener(STORAGE_CHANGE_CHANNEL, (e) => {
    const storageId = (e as CustomEvent<string>).detail;
    try {
      listener(storageId);
    } catch (err) {
      logger.warn({ err, storageId }, "storage change listener failed");
    }
  });
}

function storageChanged(storageId: string): void {
  listStorages.invalidate();
  getStorage.invalidate();
  afterCommit(() => bus.dispatchEvent(new CustomEvent(STORAGE_CHANGE_CHANNEL, { detail: storageId })));
}

async function assertNameFree(name: string, exceptId?: string): Promise<void> {
  const row = await statement("SELECT id FROM storages WHERE name = ?").get<{ id: string }>(name);
  if (row && row.id !== exceptId) throw new CrudError(`A storage named "${name}" already exists`, 409);
}

export async function addStorage(input: StorageInput): Promise<DataStorage> {
  const id = v7();
  const location = normalizeLocation(input.provider, input.location);
  await transaction(async () => {
    await assertNameFree(input.name);
    await statement("INSERT INTO storages (id, name, label, provider, location, options, secret) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      id,
      input.name,
      input.label || null,
      input.provider,
      location,
      encodeOptions(input.options ?? {}),
      encodeSecret(input.secret ?? {}),
    );
  });
  storageChanged(id);
  return (await getStorage(id))!;
}

async function connectionsUsingStorage(name: string): Promise<string[]> {
  const rows = await statement("SELECT name, host FROM connections WHERE engine = 'duckdb'").all();
  return rows
    .filter((row) => storageConnectionFormat(row.host as string) !== null && URL.parse(row.host as string)?.host === name)
    .map((row) => row.name as string)
    .sort();
}

export async function updateStorage(id: string, patch: StoragePatch): Promise<DataStorage> {
  const existing = await getStorage(id);
  if (!existing) throw new CrudError("Storage not found", 404);
  if (patch.name !== undefined && patch.name !== existing.name) {
    const usedBy = await connectionsUsingStorage(existing.name);
    if (usedBy.length > 0) {
      throw new CrudError(`Storage "${existing.name}" is used by connections: ${usedBy.join(", ")}. Update or remove them first.`, 409);
    }
  }
  const provider = patch.provider ?? existing.provider;
  const location = patch.location === undefined && provider === existing.provider ? existing.location : normalizeLocation(provider, patch.location ?? "");
  const secret = provider === existing.provider ? { ...existing.secret, ...cleanSecret(patch.secret ?? {}) } : (patch.secret ?? {});
  await transaction(async () => {
    if (patch.name !== undefined) await assertNameFree(patch.name, id);
    await statement("UPDATE storages SET name = ?, label = ?, provider = ?, location = ?, options = ?, secret = ? WHERE id = ?").run(
      patch.name ?? existing.name,
      patch.label !== undefined ? patch.label || null : existing.label,
      provider,
      location,
      encodeOptions(patch.options ?? existing.options),
      encodeSecret(secret),
      id,
    );
  });
  storageChanged(id);
  return (await getStorage(id))!;
}

export async function deleteStorage(id: string): Promise<void> {
  const existing = await getStorage(id);
  if (!existing) throw new CrudError("Storage not found", 404);
  await statement("DELETE FROM storages WHERE id = ?").run(id);
  storageChanged(id);
}
