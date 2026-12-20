import { LRUCache } from "lru-cache";
import { createGlobal } from "@/lib/global";

export type PoolKey = readonly string[];

export interface PoolRegistryOptions<Args extends unknown[], T extends {}> {
  name: string;
  idleMs: number;
  maxSize?: number;
  key(...args: Args): PoolKey;
  create(...args: Args): T;
  dispose(value: T): void;
  settled?(value: T): Promise<unknown>;
}

interface Sized {
  readonly size: number;
}

const registries = createGlobal("pool.registries", () => new Map<string, Sized>());

function createEntries<T extends {}>({ maxSize, idleMs, dispose }: PoolRegistryOptions<never, T>): LRUCache<string, T> {
  const options: LRUCache.Options<string, T, unknown> = {
    ttl: idleMs,
    ttlAutopurge: true,
    updateAgeOnGet: true,
    dispose: (value) => {
      try {
        dispose(value);
      } catch {}
    },
  };
  if (maxSize !== undefined) options.max = maxSize;
  return new LRUCache<string, T>(options);
}

export function poolRegistrySizes(): Record<string, number> {
  return Object.fromEntries([...registries].map(([name, registry]) => [name, registry.size]));
}

function serializeKey(key: PoolKey): string {
  return JSON.stringify(key);
}

export class PoolRegistry<Args extends unknown[], T extends {}> {
  #entries: LRUCache<string, T>;
  #options: PoolRegistryOptions<Args, T>;

  constructor(options: PoolRegistryOptions<Args, T>) {
    this.#options = options;
    this.#entries = createGlobal(`pool.registry.${options.name}`, () => createEntries(options));
    registries.set(options.name, this.#entries);
  }

  acquire(...args: Args): T {
    const key = this.#options.key(...args);
    const existing = this.get(key);
    if (existing !== undefined) return existing;
    const value = this.#options.create(...args);
    this.#entries.set(serializeKey(key), value);
    this.#options.settled?.(value).catch(() => this.delete(key, value));
    return value;
  }

  get(key: PoolKey): T | undefined {
    return this.#entries.get(serializeKey(key));
  }

  delete(key: PoolKey, expected?: T): void {
    const serialized = serializeKey(key);
    if (expected !== undefined && this.#entries.peek(serialized) !== expected) return;
    this.#entries.delete(serialized);
  }

  clear(): void {
    this.#entries.clear();
  }

  get size(): number {
    return this.#entries.size;
  }
}
