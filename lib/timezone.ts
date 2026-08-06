// The timezone a request's timestamps are read and rendered in.
//
// The rule for the whole app: the *database session* does the converting, and
// what crosses the wire is already in the display zone. Nothing on the client
// converts a date — the drivers deliberately return timestamps as raw strings
// (see the setTypeParser calls in postgres/pool.ts and mysql's dateStrings),
// and parsing them into JS Dates anywhere would reintroduce the machine's own
// timezone as a silent third party.
//
// This only moves values that genuinely carry an instant: Postgres
// `timestamptz`, MySQL `TIMESTAMP`, and Mongo's BSON Date. A Postgres
// `timestamp`/`date` or a MySQL `DATETIME` has no zone at all — a birthday, a
// local opening time, a legacy server-local NOW() — and shifting those would
// invent an offset the data never had. Session timezone gives that split for
// free on the SQL engines: it's the engine's own rule, not one we maintain.
import { cookies } from "next/headers";
import { DEFAULT_TIMEZONE, TIMEZONE_COOKIE } from "@/config";

// Intl throws on an unknown zone, which is the only reliable cross-runtime
// validation — the supported-values list isn't available on every runtime.
// Memoized because this runs on every query and the answer never changes for
// a given string.
const validated = new Map<string, boolean>();

function isValidTimezone(tz: string): boolean {
  const cached = validated.get(tz);
  if (cached !== undefined) return cached;
  let ok = false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    ok = true;
  } catch {
    ok = false;
  }
  validated.set(tz, ok);
  return ok;
}

/**
 * A trusted IANA zone name, or UTC.
 *
 * Every value that reaches a `SET TIME ZONE` passes through here first. The
 * input is client-controlled, so an unrecognised or malformed one falls back
 * to UTC rather than being forwarded. The statements are parameterized too,
 * but a value that reaches the database at all should be one we recognise.
 */
export function resolveTimezone(value: string | null | undefined): string {
  const tz = value?.trim();
  return tz && isValidTimezone(tz) ? tz : DEFAULT_TIMEZONE;
}

/**
 * The current request's timezone, from the cookie the client sets.
 *
 * Falls back to UTC outside a request scope — scripts, tests, and anything
 * running at module load, where `cookies()` throws.
 */
export async function requestTimezone(): Promise<string> {
  try {
    return resolveTimezone((await cookies()).get(TIMEZONE_COOKIE)?.value);
  } catch {
    return DEFAULT_TIMEZONE;
  }
}
