import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const NUL = String.fromCharCode(0);

export function range(start: number, end: number): number[] {
  return Array.from({ length: end - start }, (_, i) => start + i);
}

export function qualifiedName(...parts: (string | null)[]): string {
  return parts.filter(Boolean).join(".");
}

export function signature(...parts: unknown[]): string {
  return parts.map((p) => JSON.stringify(p)).join(NUL);
}

export function omit<T, K>(items: T[], key: (item: T) => K, exclude: K[] | undefined): T[] {
  if (!exclude || exclude.length === 0) return items;
  const excluded = new Set(exclude);
  return items.filter((i) => !excluded.has(key(i)));
}
export interface CappedProps {
  fromEnd?: boolean;
}
export function capped<T>(items: T[], length: number, { fromEnd = false }: CappedProps = {}): T[] {
  if (fromEnd) return length <= 0 ? [] : items.slice(-length);
  return items.slice(0, length);
}

export function disposable<T extends object>(value: T, dispose: () => unknown): T & AsyncDisposable {
  return Object.defineProperty(value, Symbol.asyncDispose, {
    value: async () => {
      await dispose();
    },
  }) as T & AsyncDisposable;
}

export namespace disposable {
  export function dispose(value: AsyncDisposable): Promise<void> {
    return Promise.try(() => value[Symbol.asyncDispose]());
  }
}

export function isPresent<T>(value: T): value is NonNullable<T> {
  return value !== null && value !== undefined;
}

export function toNumber(value: unknown): number {
  if (value === null || value === undefined || value === "") return NaN;
  return Number(value);
}

export function toArray<T>(value: T | T[]): T[] {
  return Array.isArray(value) ? value : [value];
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function getPath(obj: Record<string, unknown>, path: string): unknown {
  if (!path.includes(".")) return obj[path];
  let cur: unknown = obj;
  for (const seg of path.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}
