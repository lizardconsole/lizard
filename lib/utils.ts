import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const NUL = String.fromCharCode(0);

export const EMPTY_ARRAY: never[] = [];

export function range(start: number, end: number): number[] {
  return Array.from({ length: end - start }, (_, i) => start + i);
}

export function signature(...parts: unknown[]): string {
  return parts.map((p) => JSON.stringify(p)).join(NUL);
}

export function quoteIdentifier(str: string): string {
  return `"${str.replace(/"/g, '""')}"`;
}

export function quoteLiteral(str: string): string {
  return `'${str.replace(/'/g, "''")}'`;
}

// Drop every item whose key is in `exclude`. An empty/undefined `exclude` is
// a no-op, so callers can pass an optional list straight through.
export function omit<T, K>(items: T[], key: (item: T) => K, exclude: K[] | undefined): T[] {
  if (!exclude || exclude.length === 0) return items;
  const excluded = new Set(exclude);
  return items.filter((i) => !excluded.has(key(i)));
}

// The wire form of a MongoDB ObjectId: 24 hex characters. Lives here rather
// than next to the driver because the shared search/matching code needs it too
// (lib/data/search-match.ts), and that path must stay importable without
// pulling the `mongodb` package into the module graph.
const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;

export function isMongoId(value: unknown): value is string {
  return typeof value === "string" && OBJECT_ID_RE.test(value);
}

export function getPath(obj: Record<string, unknown> | null | undefined, path: string): unknown {
  if (obj == null) return undefined;
  if (!path.includes(".")) return obj[path];
  let cur: unknown = obj;
  for (const seg of path.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}
