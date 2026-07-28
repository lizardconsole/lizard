// Typed environment-variable reads, in one place.
//
// Every operational knob in this app is env-driven (see the Configuration table
// in the README), and each reader used to re-implement its own parsing — with
// slightly different ideas about what an empty string or a garbage value means.
// The rule here is uniform: a variable that is absent, empty, or unparseable
// falls back to the documented default rather than yielding `NaN`, `0` or
// `false`. A typo in a deployment's env must not silently switch a limit off.
//
//   env("LIZARD_AI_MODEL")                    → string | undefined
//   env.str("LIZARD_LOG_LEVEL", "info")       → string
//   env.int("LIZARD_AUDIT_MAX_ROWS", 1_000_000)
//   env.bool("LIZARD_LOG_QUERIES")

/** The raw value, trimmed — `undefined` when unset or empty. */
export function env(name: string): string | undefined {
  const v = process.env[name];
  if (v === undefined) return undefined;
  const trimmed = v.trim();
  return trimmed === "" ? undefined : trimmed;
}

export namespace env {
  /** A string, or `fallback` when unset/empty. */
  export function str(name: string, fallback: string): string {
    return env(name) ?? fallback;
  }

  /**
   * An integer, or `fallback` when unset, empty, non-numeric, or outside
   * [min, max]. Fractions are truncated. `min` defaults to 0 — every numeric
   * setting here is a count, a duration or a limit.
   */
  export function int(name: string, fallback: number, opts: { min?: number; max?: number } = {}): number {
    const { min = 0, max = Number.MAX_SAFE_INTEGER } = opts;
    const v = env(name);
    if (v === undefined) return fallback;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) return fallback;
    return Math.trunc(n);
  }

  /**
   * True for `1`/`true`/`yes`/`on`, false for `0`/`false`/`no`/`off` (both
   * case-insensitive); `fallback` when unset or unrecognized.
   */
  export function bool(name: string, fallback = false): boolean {
    const v = env(name)?.toLowerCase();
    if (v === undefined) return fallback;
    if (v === "1" || v === "true" || v === "yes" || v === "on") return true;
    if (v === "0" || v === "false" || v === "no" || v === "off") return false;
    return fallback;
  }
}
