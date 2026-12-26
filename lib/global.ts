import { APP_SLUG } from "@/lib/brand";

export function createGlobal<T>(key: string, create: () => T): T {
  const registry = globalThis as Record<symbol, unknown>;
  const symbol = Symbol.for(`${APP_SLUG}.${key}`);
  return (registry[symbol] ??= create()) as T;
}
