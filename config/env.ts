import type { NumberBounds } from "@/lib/types/options";
import "server-only";

export function env(name: string): string | undefined;
export function env(name: string, fallback: string): string;
export function env(name: string, fallback?: string): string | undefined {
  const trimmed = process.env[name]?.trim();
  return trimmed ? trimmed : fallback;
}

export namespace env {
  export function str(name: string, fallback: string): string {
    return env(name, fallback);
  }

  export function int(name: string, fallback: number, opts: NumberBounds = {}): number {
    const { min = 0, max = Number.MAX_SAFE_INTEGER } = opts;
    const v = env(name);
    if (v === undefined) return fallback;
    const n = parseInt(v, 10);
    if (!Number.isFinite(n) || n < min || n > max) return fallback;
    return n;
  }

  export function number(name: string, fallback: number, opts: NumberBounds = {}): number {
    const { min = 0, max = Number.MAX_VALUE } = opts;
    const v = env(name);
    if (v === undefined) return fallback;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) return fallback;
    return n;
  }

  export function bool(name: string, fallback = false): boolean {
    const v = env(name)?.toLowerCase();
    if (v === undefined) return fallback;
    if (v === "1" || v === "true") return true;
    if (v === "0" || v === "false") return false;
    return fallback;
  }
}
