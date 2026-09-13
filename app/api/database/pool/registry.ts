export interface PoolRegistryOptions<T> {
  idleMs: number;
  dispose: (value: T) => void;
}

interface Entry<T> {
  value: T;
  lastUsedAt: number;
}

export class PoolRegistry<T> {
  #entries = new Map<string, Entry<T>>();
  #idleMs: number;
  #dispose: (value: T) => void;

  constructor({ idleMs, dispose }: PoolRegistryOptions<T>) {
    this.#idleMs = idleMs;
    this.#dispose = dispose;
  }

  get(key: string): T | undefined {
    this.sweep();
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    entry.lastUsedAt = Date.now();
    return entry.value;
  }

  set(key: string, value: T): void {
    this.#entries.set(key, { value, lastUsedAt: Date.now() });
  }

  delete(key: string): void {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    this.#safeDispose(entry.value);
  }

  clear(): void {
    for (const entry of this.#entries.values()) this.#safeDispose(entry.value);
    this.#entries.clear();
  }

  get size(): number {
    return this.#entries.size;
  }

  keys(): IterableIterator<string> {
    return this.#entries.keys();
  }

  sweep(now = Date.now()): void {
    for (const [key, entry] of this.#entries) {
      if (now - entry.lastUsedAt <= this.#idleMs) continue;
      this.#entries.delete(key);
      this.#safeDispose(entry.value);
    }
  }

  #safeDispose(value: T): void {
    try {
      this.#dispose(value);
    } catch {}
  }
}
