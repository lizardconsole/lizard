import { TimeoutError } from "@/lib/timeout";
import { QueryCancelledError } from "@/app/api/database/pool/pools-helper";

export type Verification = { status: "ok" } | { status: "broken"; error: string } | { status: "unverified"; error: string };

export type BrokenVerification = Extract<Verification, { status: "broken" }>;

export const VERIFIED_OK: Verification = { status: "ok" };

const TIMEOUT_CODES = new Set(["57014", "3024", "1317", "ER_QUERY_TIMEOUT", "ER_QUERY_INTERRUPTED"]);
const TIMEOUT_TEXT = /\b(statement timeout|query timeout|timed? out|canceling statement|query interrupted)\b/i;

interface DbErrorLike {
  code?: unknown;
  errno?: unknown;
}

export function isTimeout(e: unknown): boolean {
  if (e instanceof TimeoutError || e instanceof QueryCancelledError) return true;
  const code = (e as DbErrorLike | null)?.code;
  if (typeof code === "string" && TIMEOUT_CODES.has(code)) return true;
  if (typeof code === "number" && TIMEOUT_CODES.has(String(code))) return true;
  return e instanceof Error && TIMEOUT_TEXT.test(e.message);
}

export function warningFor(v: Verification): string {
  if (v.status === "ok") return "";
  return v.status === "unverified" ? `Couldn't verify — ${v.error}` : v.error;
}

export function verificationFor(e: unknown): Verification {
  const error = e instanceof Error ? e.message : String(e);
  return isTimeout(e) ? { status: "unverified", error } : { status: "broken", error };
}
