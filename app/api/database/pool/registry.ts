import { LRUCache } from "lru-cache";
import { POOL_IDLE_TTL } from "@/config";
import { createGlobal } from "@/lib/global";
import { disposable } from "@/lib/utils";

export type PoolKey = readonly string[];

export interface PoolRegistryOptions<Args extends unknown[], T extends AsyncDisposable> {
  name: string;
  idle?: number;
  maxSize?: number;
  key(...args: Args): PoolKey;
  settled?(value: T): Promise<unknown>;
}

export type PoolCreate<Args extends unknown[], T extends AsyncDisposable> = (...args: Args) => T;

interface Sized {
  readonly size: number;
}

const registries = createGlobal("pool.registries", () => new Map<string, Sized>());

function createEntries<T extends AsyncDisposable>({ maxSize, idle = POOL_IDLE_TTL }: PoolRegistryOptions<never, T>): LRUCache<string, T> {
  const options: LRUCache.Options<string, T, unknown> = {
    ttl: idle,
    ttlAutopurge: true,
    updateAgeOnGet: true,
    dispose: (value) => void disposable.dispose(value).catch(() => {}),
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

export class PoolRegistry<Args extends unknown[], T extends AsyncDisposable> {
  #entries: LRUCache<string, T>;
  #create: PoolCreate<Args, T>;
  #options: PoolRegistryOptions<Args, T>;

  constructor(create: PoolCreate<Args, T>, options: PoolRegistryOptions<Args, T>) {
    this.#create = create;
    this.#options = options;
    this.#entries = createGlobal(`pool.registry.${options.name}`, () => createEntries(options));
    registries.set(options.name, this.#entries);
  }

  acquire(...args: Args): T {
    const key = this.#options.key(...args);
    const existing = this.get(key);
    if (existing !== undefined) return existing;
    const value = this.#create(...args);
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
