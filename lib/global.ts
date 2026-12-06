import { APP_SLUG } from "@/lib/brand";

const NAMESPACE = APP_SLUG;

export function createGlobal<T>(key: string, create: () => T): T {
  const registry = globalThis as Record<symbol, unknown>;
  const symbol = Symbol.for(`${NAMESPACE}.${key}`);
  return (registry[symbol] ??= create()) as T;
}
