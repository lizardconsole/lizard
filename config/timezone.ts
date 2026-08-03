// How a request's display timezone is carried and what it falls back to.

// Set by the client from Intl.DateTimeFormat().resolvedOptions().timeZone.
// A cookie rather than a header purely so it needs no call-site changes: it
// rides every same-origin request automatically, where a header would mean
// wrapping every fetch in the app. Readable by JS on purpose — the client
// writes it — so it deliberately isn't httpOnly, and it carries nothing
// sensitive.
export const TIMEZONE_COOKIE = "lizard_tz";

// Used when the cookie is absent, unrecognised, or we're outside a request
// scope (scripts, tests). UTC because it's the one zone that's unambiguous
// and matches what the database sessions did before this existed.
export const DEFAULT_TIMEZONE = "UTC";

// How long the timezone cookie persists before the client re-asserts it.
// A year: it's a display preference, and the client refreshes it on every
// load anyway if the browser's zone has changed.
export const TIMEZONE_COOKIE_MAX_AGE_S = 365 * 24 * 60 * 60;
