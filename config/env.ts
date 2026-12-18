import "server-only";
import { pathToFileURL } from "node:url";
import type { NumberBounds } from "@/lib/types/options";
import { fileUrlPath, resolveFromCwd } from "@/lib/resolve-path";

export function env(name: string): string | undefined;
export function env(name: string, fallback: string): string;
export function env(name: string, fallback?: string): string | undefined {
  return process.env[name] ?? fallback;
}

export namespace env {
  export function str(name: string, fallback: string): string {
    return env(name, fallback);
  }

  export namespace str {
    export function lower(name: string, fallback: string): string {
      const v = env(name, fallback);
      if (v !== v.toLowerCase()) throw new Error(`${name} must be lowercase (got "${v}")`);
      return v;
    }

    export function array(name: string, fallback: string[]): string[] {
      const v = env(name);
      if (v === undefined) return fallback;
      const items = v.split(",");
      if (items.includes("")) throw new Error(`${name} has an empty item in its comma-separated list (got "${v}")`);
      return items;
    }
  }

  export function int(name: string, fallback: number, opts: NumberBounds = {}): number {
    const v = env(name);
    if (v === undefined) return fallback;
    const n = Number(v);
    if (!Number.isInteger(n) || String(n) !== v) throw new Error(`${name} must be a whole number (got "${v}")`);
    return inRange(name, n, opts.min ?? 0, opts.max ?? Number.MAX_SAFE_INTEGER);
  }

  export function number(name: string, fallback: number, opts: NumberBounds = {}): number {
    const v = env(name);
    if (v === undefined) return fallback;
    const n = Number(v);
    if (!Number.isFinite(n) || String(n) !== v) throw new Error(`${name} must be a number (got "${v}")`);
    return inRange(name, n, opts.min ?? 0, opts.max ?? Number.MAX_VALUE);
  }

  function inRange(name: string, n: number, min: number, max: number): number {
    if (n >= min && n <= max) return n;
    const bounds = max === Number.MAX_SAFE_INTEGER || max === Number.MAX_VALUE ? `at least ${min}` : `between ${min} and ${max}`;
    throw new Error(`${name} must be ${bounds} (got ${n})`);
  }

  export function bool(name: string, fallback = false): boolean {
    const v = env(name);
    if (v === undefined) return fallback;
    if (v === "1" || v === "true") return true;
    if (v === "0" || v === "false") return false;
    throw new Error(`${name} must be true, false, 1 or 0 (got "${v}")`);
  }
  function isOption<T extends string>(options: ReadonlySet<T>, value: string): value is T {
    return options.has(value as T);
  }

  export function oneOf<T extends string>(name: string, options: ReadonlySet<T>): T | undefined;
  export function oneOf<T extends string>(name: string, options: ReadonlySet<T>, fallback: T): T;
  export function oneOf<T extends string>(name: string, options: ReadonlySet<T>, fallback?: T): T | undefined {
    const v = env(name);
    if (v === undefined) return fallback;
    if (!isOption(options, v)) throw new Error(`${name} must be one of ${[...options].join(", ")} (got "${v}")`);
    return v;
  }

  export namespace oneOf {
    export function array<T extends string>(name: string, options: ReadonlySet<T>, fallback: T[]): T[] {
      const items = str.array(name, fallback);
      const unknown = items.find((item) => !isOption(options, item));
      if (unknown !== undefined) throw new Error(`${name} may only list ${[...options].join(", ")} (got "${unknown}")`);
      return items as T[];
    }
  }

  const urls = new Map<string, URL>();

  const PATH_PROTOCOLS = new Set(["file:", "sqlite:"]);

  function resolvePathUrl(name: string, parsed: URL): URL {
    if (!PATH_PROTOCOLS.has(parsed.protocol)) return parsed;
    if (parsed.search || parsed.hash) {
      throw new Error(`${name} has "?" or "#" in its path — percent-encode them as %3F and %23`);
    }
    let path: string;
    try {
      path = fileUrlPath(parsed);
    } catch {
      throw new Error(`${name} has a "%" that isn't a valid escape — write a literal % as %25`);
    }
    if (!parsed.host) return parsed;
    return new URL(`${parsed.protocol}//${pathToFileURL(resolveFromCwd(path)).pathname}`);
  }

  function assertDecodableCredentials(name: string, parsed: URL): void {
    try {
      decodeURIComponent(parsed.username);
      decodeURIComponent(parsed.password);
    } catch {
      throw new Error(`${name} has a "%" in its username or password that isn't a valid escape — write a literal % as %25`);
    }
  }

  export function url(name: string): URL | undefined;
  export function url(name: string, fallback: string): URL;
  export function url(name: string, fallback?: string): URL | undefined {
    const v = fallback === undefined ? env(name) : env(name, fallback);
    if (v === undefined) return undefined;
    const key = `${name}=${v}`;
    const cached = urls.get(key);
    if (cached) return cached;
    let parsed: URL;
    try {
      parsed = new URL(v);
    } catch {
      throw new Error(`${name} is not a valid URL — percent-encode special characters (@ # / ?) in usernames and passwords`);
    }
    assertDecodableCredentials(name, parsed);
    const resolved = resolvePathUrl(name, parsed);
    urls.set(key, resolved);
    return resolved;
  }
}
