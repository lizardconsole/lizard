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

// IANA's own "backward" compatibility links — deprecated zone names that
// `Intl` still resolves without error (so isValidTimezone below would accept
// them), but that a database's own bundled zoneinfo can reject outright.
// Concretely: Debian's `tzdata` package (what the official Postgres/MySQL
// Docker images use) ships the *text* link table (tzdata.zi) but not the
// compiled binary files for the deprecated names themselves — only the
// canonical target exists on disk. `Asia/Calcutta` (still what some OSes
// report for India) is the case that surfaced this: valid per `Intl`,
// rejected by Postgres with `invalid value for parameter "TimeZone"`.
//
// Generated from the actual `backward` links (`grep '^L'
// /usr/share/zoneinfo/tzdata.zi`) in the postgres:18.4 image, tzdata 2026b —
// the current, complete set as of this writing, minus 5 entries confirmed
// (empirically, against that same image) to already work as literal values —
// UTC/GMT/GMT+0/GMT-0/GMT0 are special-cased by Postgres itself, not
// resolved via a zoneinfo file lookup the way every other name here is,
// so remapping them would be a needless, surprising rewrite of an input
// that was never actually broken. Re-extract the same way to refresh if a
// future tzdata release adds more (re-verify anything UTC/GMT-shaped before
// including it, for the same reason).
const LEGACY_ZONE_ALIASES: Record<string, string> = {
  "Africa/Asmera": "Africa/Asmara",
  "Africa/Timbuktu": "Africa/Bamako",
  "America/Argentina/ComodRivadavia": "America/Argentina/Catamarca",
  "America/Atka": "America/Adak",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Catamarca": "America/Argentina/Catamarca",
  "America/Coral_Harbour": "America/Atikokan",
  "America/Cordoba": "America/Argentina/Cordoba",
  "America/Ensenada": "America/Tijuana",
  "America/Fort_Wayne": "America/Indiana/Indianapolis",
  "America/Godthab": "America/Nuuk",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Jujuy": "America/Argentina/Jujuy",
  "America/Knox_IN": "America/Indiana/Knox",
  "America/Kralendijk": "America/Curacao",
  "America/Louisville": "America/Kentucky/Louisville",
  "America/Lower_Princes": "America/Curacao",
  "America/Marigot": "America/Port_of_Spain",
  "America/Mendoza": "America/Argentina/Mendoza",
  "America/Montreal": "America/Toronto",
  "America/Nipigon": "America/Toronto",
  "America/Pangnirtung": "America/Iqaluit",
  "America/Porto_Acre": "America/Rio_Branco",
  "America/Rainy_River": "America/Winnipeg",
  "America/Rosario": "America/Argentina/Cordoba",
  "America/Santa_Isabel": "America/Tijuana",
  "America/Shiprock": "America/Denver",
  "America/St_Barthelemy": "America/Port_of_Spain",
  "America/Thunder_Bay": "America/Toronto",
  "America/Virgin": "America/St_Thomas",
  "America/Yellowknife": "America/Edmonton",
  "Antarctica/South_Pole": "Antarctica/McMurdo",
  "Arctic/Longyearbyen": "Europe/Oslo",
  "Asia/Ashkhabad": "Asia/Ashgabat",
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Choibalsan": "Asia/Ulaanbaatar",
  "Asia/Chongqing": "Asia/Shanghai",
  "Asia/Chungking": "Asia/Shanghai",
  "Asia/Dacca": "Asia/Dhaka",
  "Asia/Harbin": "Asia/Shanghai",
  "Asia/Istanbul": "Europe/Istanbul",
  "Asia/Kashgar": "Asia/Urumqi",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Macao": "Asia/Macau",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Asia/Tel_Aviv": "Asia/Jerusalem",
  "Asia/Thimbu": "Asia/Thimphu",
  "Asia/Ujung_Pandang": "Asia/Makassar",
  "Asia/Ulan_Bator": "Asia/Ulaanbaatar",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Atlantic/Jan_Mayen": "Europe/Oslo",
  "Australia/ACT": "Australia/Sydney",
  "Australia/Canberra": "Australia/Sydney",
  "Australia/Currie": "Australia/Hobart",
  "Australia/LHI": "Australia/Lord_Howe",
  "Australia/NSW": "Australia/Sydney",
  "Australia/North": "Australia/Darwin",
  "Australia/Queensland": "Australia/Brisbane",
  "Australia/South": "Australia/Adelaide",
  "Australia/Tasmania": "Australia/Hobart",
  "Australia/Victoria": "Australia/Melbourne",
  "Australia/West": "Australia/Perth",
  "Australia/Yancowinna": "Australia/Broken_Hill",
  "Brazil/Acre": "America/Rio_Branco",
  "Brazil/DeNoronha": "America/Noronha",
  "Brazil/East": "America/Sao_Paulo",
  "Brazil/West": "America/Manaus",
  "CET": "Europe/Brussels",
  "CST6CDT": "America/Chicago",
  "Canada/Atlantic": "America/Halifax",
  "Canada/Central": "America/Winnipeg",
  "Canada/Eastern": "America/Toronto",
  "Canada/Mountain": "America/Edmonton",
  "Canada/Newfoundland": "America/St_Johns",
  "Canada/Pacific": "America/Vancouver",
  "Canada/Saskatchewan": "America/Regina",
  "Canada/Yukon": "America/Whitehorse",
  "Chile/Continental": "America/Santiago",
  "Chile/EasterIsland": "Pacific/Easter",
  "Cuba": "America/Havana",
  "EET": "Europe/Athens",
  "EST": "America/Panama",
  "EST5EDT": "America/New_York",
  "Egypt": "Africa/Cairo",
  "Eire": "Europe/Dublin",
  "Etc/GMT+0": "Etc/GMT",
  "Etc/GMT-0": "Etc/GMT",
  "Etc/GMT0": "Etc/GMT",
  "Etc/Greenwich": "Etc/GMT",
  "Etc/UCT": "Etc/UTC",
  "Etc/Universal": "Etc/UTC",
  "Etc/Zulu": "Etc/UTC",
  "Europe/Belfast": "Europe/London",
  "Europe/Bratislava": "Europe/Prague",
  "Europe/Busingen": "Europe/Zurich",
  "Europe/Kiev": "Europe/Kyiv",
  "Europe/Mariehamn": "Europe/Helsinki",
  "Europe/Nicosia": "Asia/Nicosia",
  "Europe/Podgorica": "Europe/Belgrade",
  "Europe/San_Marino": "Europe/Rome",
  "Europe/Tiraspol": "Europe/Chisinau",
  "Europe/Uzhgorod": "Europe/Kyiv",
  "Europe/Vatican": "Europe/Rome",
  "Europe/Zaporozhye": "Europe/Kyiv",
  "GB": "Europe/London",
  "GB-Eire": "Europe/London",
  "Greenwich": "Etc/GMT",
  "HST": "Pacific/Honolulu",
  "Hongkong": "Asia/Hong_Kong",
  "Iceland": "Atlantic/Reykjavik",
  "Iran": "Asia/Tehran",
  "Israel": "Asia/Jerusalem",
  "Jamaica": "America/Jamaica",
  "Japan": "Asia/Tokyo",
  "Kwajalein": "Pacific/Kwajalein",
  "Libya": "Africa/Tripoli",
  "MET": "Europe/Brussels",
  "MST": "America/Phoenix",
  "MST7MDT": "America/Denver",
  "Mexico/BajaNorte": "America/Tijuana",
  "Mexico/BajaSur": "America/Mazatlan",
  "Mexico/General": "America/Mexico_City",
  "NZ": "Pacific/Auckland",
  "NZ-CHAT": "Pacific/Chatham",
  "Navajo": "America/Denver",
  "PRC": "Asia/Shanghai",
  "PST8PDT": "America/Los_Angeles",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Johnston": "Pacific/Honolulu",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Samoa": "Pacific/Pago_Pago",
  "Pacific/Truk": "Pacific/Chuuk",
  "Pacific/Yap": "Pacific/Chuuk",
  "Poland": "Europe/Warsaw",
  "Portugal": "Europe/Lisbon",
  "ROC": "Asia/Taipei",
  "ROK": "Asia/Seoul",
  "Singapore": "Asia/Singapore",
  "Turkey": "Europe/Istanbul",
  "UCT": "Etc/UTC",
  "US/Alaska": "America/Anchorage",
  "US/Aleutian": "America/Adak",
  "US/Arizona": "America/Phoenix",
  "US/Central": "America/Chicago",
  "US/East-Indiana": "America/Indiana/Indianapolis",
  "US/Eastern": "America/New_York",
  "US/Hawaii": "Pacific/Honolulu",
  "US/Indiana-Starke": "America/Indiana/Knox",
  "US/Michigan": "America/Detroit",
  "US/Mountain": "America/Denver",
  "US/Pacific": "America/Los_Angeles",
  "US/Samoa": "Pacific/Pago_Pago",
  "Universal": "Etc/UTC",
  "W-SU": "Europe/Moscow",
  "WET": "Europe/Lisbon",
  "Zulu": "Etc/UTC",
};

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
 *
 * A known legacy alias (LEGACY_ZONE_ALIASES) is rewritten to its canonical
 * name first — both so it's the *correct* zone rather than a UTC fallback,
 * and because that canonical name is what a database's zoneinfo actually has
 * a file for. app/api/database/postgres/pool.ts still catches a `SET`
 * failure and falls back to UTC as a last resort, for any zone this map
 * doesn't happen to cover.
 */
export function resolveTimezone(value: string | null | undefined): string {
  const tz = value?.trim();
  if (!tz) return DEFAULT_TIMEZONE;
  const canonical = LEGACY_ZONE_ALIASES[tz] ?? tz;
  return isValidTimezone(canonical) ? canonical : DEFAULT_TIMEZONE;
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
 * "Today" as the requester sees it, not the server — a naive `new
 * Date().toISOString().slice(0, 10)` reads the server's UTC clock, which is
 * the wrong calendar day for anyone west of UTC in the morning or east of it
 * near midnight.
 */
export function todayInZone(timezone: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "01";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * Renders a UTC "YYYY-MM-DD HH:MM:SS" into `timezone`, same shape out.
 *
 * For timestamps out of the metadata store: SQLite's `datetime('now')` is UTC
 * and carries no zone marker, and SQLite has no session timezone, so this one
 * store can't follow the engine-converts rule at the top of this file.
 *
 * sv-SE because its locale format is already `YYYY-MM-DD HH:mm:ss` — the shape
 * the column is stored in — so no part-by-part reassembly is needed.
 */
export function formatUtcInZone(utc: string, timezone: string): string {
  const at = new Date(`${utc.replace(" ", "T")}Z`);
  if (Number.isNaN(at.getTime())) return utc;
  return at.toLocaleString("sv-SE", { timeZone: timezone });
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
