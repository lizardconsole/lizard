import { createGlobal } from "@/lib/global";
import { cache } from "./keyv";

export interface CacheNamespace {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown, ttlMs?: number): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
}

class EpochNamespace implements CacheNamespace {
  readonly #name: string;

  constructor(name: string) {
    this.#name = name;
  }

  get #epochKey(): string {
    return `ns:${this.#name}:epoch`;
  }

  async #prefix(): Promise<string> {
    return `ns:${this.#name}:${(await cache.get<number>(this.#epochKey)) ?? 0}:`;
  }

  async get<T>(key: string): Promise<T | undefined> {
    return cache.get<T>((await this.#prefix()) + key);
  }

  async set(key: string, value: unknown, ttlMs?: number): Promise<void> {
    await cache.set((await this.#prefix()) + key, value, ttlMs);
  }

  async delete(key: string): Promise<void> {
    await cache.delete((await this.#prefix()) + key);
  }

  async clear(): Promise<void> {
    await cache.set(this.#epochKey, ((await cache.get<number>(this.#epochKey)) ?? 0) + 1);
  }
}

export function cacheNamespace(name: string): CacheNamespace {
  return createGlobal(`cache.namespace.${name}`, () => new EpochNamespace(name));
}
