import { env } from "./env";

export const TIMEZONE_COOKIE = env.str.lower("LIZARD_TIMEZONE_COOKIE", "lizard_tz");
export const DEFAULT_TIMEZONE = env.str("LIZARD_DEFAULT_TIMEZONE", "UTC");
export const TIMEZONE_COOKIE_MAX_AGE_SECONDS = env.int("LIZARD_TIMEZONE_COOKIE_MAX_AGE_SECONDS", 365 * 24 * 60 * 60);
