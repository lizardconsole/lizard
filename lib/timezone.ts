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
 * An IANA zone as a fixed UTC offset ("+05:30", "-04:00", "+00:00").
 *
 * MySQL's `SET time_zone` only accepts a named zone ("Asia/Kolkata") when the
 * server's mysql.time_zone* tables have been populated via
 * mysql_tzinfo_to_sql — not the default on a fresh install (including the
 * official Docker image), and not something this app can assume. It always
 * accepts a numeric offset, though, so that's what MySQL sessions get instead
 * of the name — Postgres keeps the name since its zoneinfo is bundled and
 * always available.
 */
export function toUtcOffset(tz: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  const minutes = Math.round((asUtc - at.getTime()) / 60_000);
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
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
