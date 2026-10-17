import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deserialize, serialize } from "node:v8";
import { Redis } from "ioredis";
import type { CacheEntry, CacheHandler } from "next/dist/server/lib/cache-handlers/types";

const NAMESPACE = "use-cache";
const REDIS_PREFIX = "lizard:next:";
const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;

interface StoredEntry extends Omit<CacheEntry, "value"> {
  value: Uint8Array;
}

interface Store {
  read(key: string): Promise<Buffer | null>;
  write(key: string, data: Buffer): Promise<void>;
  remove(key: string): Promise<void>;
  tagTimes(tags: string[]): Promise<number[]>;
  touchTags(tags: string[], at: number): Promise<void>;
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function ttlSeconds(): number {
  const value = Number(process.env.LIZARD_FILE_CACHE_TTL_SECONDS);
  return Number.isFinite(value) && value >= 60 ? value : DEFAULT_TTL_SECONDS;
}

function fileStore(root: string): Store {
  const entryFile = (key: string) => path.join(root, "next", NAMESPACE, `${digest(key)}.bin`);
  const tagFile = (tag: string) => path.join(root, "next", "tags", digest(tag));
  async function writeAtomic(file: string, data: Buffer | string) {
    await mkdir(path.dirname(file), { recursive: true });
    const staging = `${file}.${process.pid}.${Date.now()}.part`;
    try {
      await writeFile(staging, data);
      await rename(staging, file);
    } finally {
      await rm(staging, { force: true });
    }
  }
  return {
    read: (key) => readFile(entryFile(key)).catch(() => null),
    write: (key, data) => writeAtomic(entryFile(key), data),
    remove: (key) => rm(entryFile(key), { force: true }),
    tagTimes: (tags) => Promise.all(tags.map((tag) => readFile(tagFile(tag), "utf8").then(Number, () => 0))),
    touchTags: async (tags, at) => {
      await Promise.all(tags.map((tag) => writeAtomic(tagFile(tag), String(at))));
    },
  };
}

function redisStore(url: string): Store {
  const client = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 2 });
  client.on("error", (err: Error) => console.warn("[lizard] next cache redis error:", err.message));
  const entryKey = (key: string) => `${REDIS_PREFIX}${NAMESPACE}:${digest(key)}`;
  const tagsKey = `${REDIS_PREFIX}tags`;
  return {
    read: (key) => client.getBuffer(entryKey(key)),
    write: async (key, data) => {
      await client.set(entryKey(key), data, "EX", ttlSeconds());
    },
    remove: async (key) => {
      await client.del(entryKey(key));
    },
    tagTimes: async (tags) => (tags.length === 0 ? [] : (await client.hmget(tagsKey, ...tags)).map((v) => Number(v ?? 0))),
    touchTags: async (tags, at) => {
      if (tags.length > 0) await client.hset(tagsKey, Object.fromEntries(tags.map((tag) => [tag, String(at)])));
    },
  };
}

function createStore(): Store {
  const url = (process.env.LIZARD_CACHE_URL || `file://${path.join(tmpdir(), "lizard.sqlite")}`).trim();
  if (url.startsWith("redis://") || url.startsWith("rediss://")) return redisStore(url);
  if (url.startsWith("file://"))
    return fileStore(path.resolve(/*turbopackIgnore: true*/ process.cwd(), decodeURIComponent(url.slice("file://".length))));
  throw new Error("LIZARD_CACHE_URL must start with file://, redis:// or rediss://");
}

const STORE = Symbol.for("lizard.next-cache.use-cache");

interface StoreRegistry {
  [STORE]?: Store;
}

function store(): Store {
  const registry = globalThis as StoreRegistry;
  registry[STORE] ??= createStore();
  return registry[STORE];
}

async function latestTagTime(tags: string[]): Promise<number> {
  const unique = [...new Set(tags.filter(Boolean))];
  return unique.length === 0 ? 0 : Math.max(0, ...(await store().tagTimes(unique)));
}

const handler: CacheHandler = {
  async get(cacheKey, softTags) {
    const data = await store().read(cacheKey);
    if (!data) return undefined;
    const entry = deserialize(data) as StoredEntry;
    const expired = Date.now() > entry.timestamp + entry.revalidate * 1000;
    const invalidated = (await latestTagTime([...entry.tags, ...softTags])) > entry.timestamp;
    if (expired || invalidated) {
      await store().remove(cacheKey);
      return undefined;
    }
    return { ...entry, value: new Blob([new Uint8Array(entry.value)]).stream() };
  },

  async set(cacheKey, pendingEntry) {
    const entry = await pendingEntry;
    let value: Uint8Array;
    try {
      value = new Uint8Array(await new Response(entry.value).arrayBuffer());
    } catch {
      return;
    }
    const stored: StoredEntry = { ...entry, value };
    await store().write(cacheKey, serialize(stored));
  },

  async refreshTags() {},

  async getExpiration(tags) {
    return latestTagTime(tags);
  },

  async updateTags(tags) {
    await store().touchTags([...new Set(tags)], Date.now());
  },
};

export default handler;
