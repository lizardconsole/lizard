// Whole-day semantics for date values whose time is optional.
//
// Two places let someone give a date without a time — the table filter builder
// and the dashboard date-range picker — and in both the absence of a time
// means "the whole day" rather than midnight. The rules for turning that into
// a concrete bound live here once, so a filter and a dashboard variable can't
// disagree about what "the 2nd" covers.

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * "2026-08-02 09:30" → ["2026-08-02", "09:30"]; a bare date → ["2026-08-02", ""].
 *
 * Seconds are dropped: both editors bind an `<input type="time">`, which is
 * HH:mm, and keeping a stray :00 would make an untouched value look edited.
 */
export function splitDateAndTime(value: string): [string, string] {
  const [date = "", time = ""] = value.trim().split(/[T ]/);
  return [date, time.slice(0, 5)];
}

/** The inverse. An empty time yields a bare date — which is the "whole day" signal. */
export function joinDateAndTime(date: string, time: string): string {
  if (!date) return "";
  return time ? `${date} ${time}` : date;
}

/** True for "2026-08-02" but not "2026-08-02 09:30" — i.e. no time was given. */
export function isDateOnly(value: unknown): boolean {
  return typeof value === "string" && DATE_ONLY.test(value.trim());
}

/**
 * The day after `date`, as "YYYY-MM-DD".
 *
 * Computed through UTC on purpose: parsing a bare date in local time and
 * formatting it back can land on the previous or next day depending on the
 * server's offset, which would silently shift every range by a day for half
 * the world. UTC in and UTC out is a pure calendar increment.
 */
export function nextDay(date: string): string {
  const d = new Date(`${date.trim()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** First instant of the given day. */
export function dayStart(date: string): string {
  return `${date.trim()} 00:00:00`;
}

/**
 * Last instant of the given day, for callers that need an inclusive upper
 * bound.
 *
 * SQL generation should prefer a half-open bound instead (`< dayStart(nextDay)`),
 * which can't miss sub-second values just before midnight. This exists for the
 * places that must produce a single closed value — substituting `${var.to}`
 * into panel SQL whose comparison operator we don't control.
 */
export function dayEnd(date: string): string {
  return `${date.trim()} 23:59:59`;
}
