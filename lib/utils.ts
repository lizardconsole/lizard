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
  return `"${str.replaceAll('"', '""')}"`;
}

export function quoteLiteral(str: string): string {
  return `'${str.replaceAll("'", "''")}'`;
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

const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;

export function isMongoId(value: unknown): value is string {
  return typeof value === "string" && OBJECT_ID_RE.test(value);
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

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}
