// The date-range quick picks — Grafana's quick-range convention.
//
// Lives in lib/ rather than beside the picker that renders it because a
// dashboard's *default* range is one of these too: the settings page stores a
// preset by label and defaultDatetimeVariable() resolves it at page load, so
// "opens on Last 24 hours" and "click Last 24 hours" produce the same range
// from the same definition instead of two lists that drift apart.
import { format, subDays, subMinutes, subMonths, subYears, startOfYear, endOfYear } from "date-fns";

// Most presets are "from X to now" (just a `from` fn); "Last year" is a fixed
// prior calendar year, so it needs its own `to` as well rather than `now`.
export interface DatePreset {
  label: string;
  from: (now: Date) => Date;
  to?: (now: Date) => Date;
  /**
   * Whether this range is finer than a day, and so needs a time to mean
   * anything. "Last 6 hours" does; "Last 7 days" doesn't, and emitting a time
   * for it would pin the range to whatever o'clock the button was pressed.
   */
  subDay?: boolean;
}

// Shared month/year tier appended to both DATE_PRESETS and TIME_PRESETS, so
// "including year" ranges are available regardless of whether the variable
// includes time-of-day.
const YEAR_TIER: DatePreset[] = [
  { label: "Last 90 days", from: (now) => subDays(now, 89) },
  { label: "Last 6 months", from: (now) => subMonths(now, 6) },
  { label: "Last 12 months", from: (now) => subMonths(now, 12) },
  { label: "This year", from: (now) => startOfYear(now) },
  { label: "Last year", from: (now) => startOfYear(subYears(now, 1)), to: (now) => endOfYear(subYears(now, 1)) },
];

/** Day-granularity picks, for a range that carries no time of day. */
export const DATE_PRESETS: DatePreset[] = [
  { label: "Today", from: (now) => now },
  { label: "Last 7 days", from: (now) => subDays(now, 6) },
  { label: "Last 30 days", from: (now) => subDays(now, 29) },
  ...YEAR_TIER,
];

/** The same, plus the sub-day "last N minutes/hours" picks. */
export const TIME_PRESETS: DatePreset[] = [
  { label: "Last 15 minutes", from: (now) => subMinutes(now, 15), subDay: true },
  { label: "Last 30 minutes", from: (now) => subMinutes(now, 30), subDay: true },
  { label: "Last 1 hour", from: (now) => subMinutes(now, 60), subDay: true },
  { label: "Last 3 hours", from: (now) => subMinutes(now, 180), subDay: true },
  { label: "Last 6 hours", from: (now) => subMinutes(now, 360), subDay: true },
  { label: "Last 12 hours", from: (now) => subMinutes(now, 720), subDay: true },
  { label: "Last 24 hours", from: (now) => subMinutes(now, 1440), subDay: true },
  { label: "Last 7 days", from: (now) => subDays(now, 6) },
  { label: "Last 30 days", from: (now) => subDays(now, 29) },
  ...YEAR_TIER,
];

/**
 * A preset's concrete from/to.
 *
 * Day-granular presets ("Last 7 days", "This year") emit bare dates — they
 * mean whole days, and stamping the current clock time onto them would both
 * clutter the label and quietly exclude part of the first and last day.
 * Sub-day presets ("Last 6 hours") carry the time, because that's the whole
 * point of them.
 */
export function resolvePreset(preset: DatePreset, now: Date = new Date()): { from: string; to: string } {
  const fmt = preset.subDay ? "yyyy-MM-dd HH:mm" : "yyyy-MM-dd";
  return { from: format(preset.from(now), fmt), to: format(preset.to ? preset.to(now) : now, fmt) };
}

/**
 * The preset a stored label names, or null for an unset or stale one.
 *
 * TIME_PRESETS is the superset (it contains every DATE_PRESETS label except
 * "Today"), so one lookup covers both lists. Labels are what's persisted:
 * they're already the stable, human-meaningful name of each range, and a
 * parallel set of ids would be a second thing to keep in step for nothing.
 */
export function findPreset(label: string | undefined): DatePreset | null {
  if (!label) return null;
  return TIME_PRESETS.find((p) => p.label === label) ?? DATE_PRESETS.find((p) => p.label === label) ?? null;
}

export const DEFAULT_PRESET: DatePreset = { label: "Last 7 days", from: (now) => subDays(now, 6) };

export function minutesPreset(minutes: number): DatePreset {
  if (minutes <= 1440) {
    const hours = minutes / 60;
    const label =
      minutes < 60 || !Number.isInteger(hours)
        ? `Last ${minutes} minutes`
        : `Last ${hours} ${hours === 1 ? "hour" : "hours"}`;
    return { label, from: (now) => subMinutes(now, minutes), subDay: true };
  }
  const days = Math.round(minutes / 1440);
  return { label: `Last ${days} days`, from: (now) => subDays(now, days - 1) };
}

export function resolveStoredPreset(value: string | undefined): DatePreset | null {
  const preset = findPreset(value);
  if (preset) return preset;
  const minutes = Number(value);
  return value && Number.isFinite(minutes) && minutes > 0 ? minutesPreset(minutes) : null;
}
