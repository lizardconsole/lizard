import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Redis } from "ioredis";
import { createDisk, type Disk } from "@minimajs/disk";
import { createFsDriver } from "@minimajs/disk/adapters";
import { atomicWrite } from "@minimajs/disk/plugins";
import { parseCacheUrl, type CacheConfig } from "./config";
import { RedisDiskDriver } from "./redis-driver";

export interface CacheStore {
  config: CacheConfig;
  disk: Disk;
  persistentDisk: Disk;
  localRoot: string;
  redis: Redis | null;
}

export interface CacheStoreOptions {
  url: string;
  ttlSeconds: number;
  onError(err: Error): void;
}

const REDIS_KEY_PREFIX = "lizard:cache:";

export const DEFAULT_CACHE_URL = pathToFileURL(path.join(tmpdir(), "lizard-cache")).href;

export function createCacheStore({ url, ttlSeconds, onError }: CacheStoreOptions): CacheStore {
  const config = parseCacheUrl(url);
  if (config.kind === "file") {
    const root = `${pathToFileURL(config.root).href.replace(/\/$/, "")}/`;
    const disk = createDisk({ driver: createFsDriver({ root }) }, atomicWrite());
    return { config, disk, persistentDisk: disk, localRoot: config.root, redis: null };
  }
  const client = new Redis(config.url, { lazyConnect: true, maxRetriesPerRequest: 2 });
  client.on("error", onError);
  return {
    config,
    disk: createDisk({ driver: new RedisDiskDriver(client, { prefix: REDIS_KEY_PREFIX, ttlSeconds }) }),
    persistentDisk: createDisk({ driver: new RedisDiskDriver(client, { prefix: REDIS_KEY_PREFIX, ttlSeconds: 0 }) }),
    localRoot: path.join(tmpdir(), "lizard-cache"),
    redis: client,
  };
}
