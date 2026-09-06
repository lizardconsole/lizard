// Typed environment-variable reads. Unset/empty/unparseable always falls back
// to the default rather than NaN/0/false, so a typo in a deployment's env
// can't silently switch a limit off.

export function env(name: string): string | undefined {
  const v = process.env[name];
  if (v === undefined) return undefined;
  const trimmed = v.trim();
  return trimmed === "" ? undefined : trimmed;
}

export namespace env {
  export function str(name: string, fallback: string): string {
    return env(name) ?? fallback;
  }

  export function int(name: string, fallback: number, opts: { min?: number; max?: number } = {}): number {
    const { min = 0, max = Number.MAX_SAFE_INTEGER } = opts;
    const v = env(name);
    if (v === undefined) return fallback;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) return fallback;
    return Math.trunc(n);
  }

  export function float(name: string, fallback: number, opts: { min?: number; max?: number } = {}): number {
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
    if (v === "1" || v === "true" || v === "yes" || v === "on") return true;
    if (v === "0" || v === "false" || v === "no" || v === "off") return false;
    return fallback;
  }
}
