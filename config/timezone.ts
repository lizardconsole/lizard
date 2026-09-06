// How a request's display timezone is carried and what it falls back to.
import { env } from "./env";

export const TIMEZONE_COOKIE = env.str("LIZARD_TIMEZONE_COOKIE", "lizard_tz");
export const DEFAULT_TIMEZONE = env.str("LIZARD_DEFAULT_TIMEZONE", "UTC");
export const TIMEZONE_COOKIE_MAX_AGE_S = env.int("LIZARD_TIMEZONE_COOKIE_MAX_AGE_S", 365 * 24 * 60 * 60);
