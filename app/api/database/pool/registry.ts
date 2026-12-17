export type PoolKey = readonly string[];

export interface PoolRegistryOptions<Args extends unknown[], T> {
  idleMs: number;
  key(...args: Args): PoolKey;
  create(...args: Args): T;
  dispose(value: T): void;
  settled?(value: T): Promise<unknown>;
}

interface Entry<T> {
  value: T;
  lastUsedAt: number;
}

function serializeKey(key: PoolKey): string {
  return JSON.stringify(key);
}

export class PoolRegistry<Args extends unknown[], T> {
  #entries = new Map<string, Entry<T>>();
  #options: PoolRegistryOptions<Args, T>;

  constructor(options: PoolRegistryOptions<Args, T>) {
    this.#options = options;
  }

  acquire(...args: Args): T {
    const key = this.#options.key(...args);
    const existing = this.get(key);
    if (existing !== undefined) return existing;
    const value = this.#options.create(...args);
    this.#entries.set(serializeKey(key), { value, lastUsedAt: Date.now() });
    this.#options.settled?.(value).catch(() => this.delete(key, value));
    return value;
  }

  get(key: PoolKey): T | undefined {
    this.sweep();
    const entry = this.#entries.get(serializeKey(key));
    if (!entry) return undefined;
    entry.lastUsedAt = Date.now();
    return entry.value;
  }

  delete(key: PoolKey, expected?: T): void {
    const serialized = serializeKey(key);
    const entry = this.#entries.get(serialized);
    if (!entry || (expected !== undefined && entry.value !== expected)) return;
    this.#entries.delete(serialized);
    this.#safeDispose(entry.value);
  }

  clear(): void {
    for (const entry of this.#entries.values()) this.#safeDispose(entry.value);
    this.#entries.clear();
  }

  get size(): number {
    return this.#entries.size;
  }

  sweep(now = Date.now()): void {
    for (const [key, entry] of this.#entries) {
      if (now - entry.lastUsedAt <= this.#options.idleMs) continue;
      this.#entries.delete(key);
      this.#safeDispose(entry.value);
    }
  }

  #safeDispose(value: T): void {
    try {
      this.#options.dispose(value);
    } catch {}
  }
}
