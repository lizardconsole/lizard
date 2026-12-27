import { errorMessage } from "@/lib/errors";
import { TimeoutError } from "@/lib/promise";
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

/**
 * Matches driver messages for a database that can't be reached or signed in to, which no rewritten query can fix:
 * Node socket codes (`ECONNREFUSED`, `ENOTFOUND`, …), "connection refused", "unable to connect", failed logins.
 */
function isConnectionFailure(message: string): boolean {
  return /\b(ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|connection refused|connection terminated|(could not|unable to|failed to) connect|(password )?authentication failed|access denied for user)\b/i.test(
    message,
  );
}

export function isDatabaseUnavailable(e: unknown): boolean {
  return isTimeout(e) || isConnectionFailure(errorMessage(e));
}

export function warningFor(v: Verification): string {
  if (v.status === "ok") return "";
  return v.status === "unverified" ? `Couldn't verify — ${v.error}` : v.error;
}

export function verificationFor(e: unknown): Verification {
  const error = errorMessage(e);
  return isDatabaseUnavailable(e) ? { status: "unverified", error } : { status: "broken", error };
}
