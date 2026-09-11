// The date-range quick picks — Grafana's quick-range convention.
//
// Lives in lib/ rather than beside the picker that renders it because a
// dashboard's *default* range is one of these too.
import { format, subDays, subMinutes, subMonths, subYears, startOfYear, endOfYear } from "date-fns";

export const DATETIME_UNITS = [
  "minutes",
  "hours",
  "days",
  "weeks",
  "months",
  "years",
  "today",
  "this_year",
  "last_year",
] as const;

export type DatetimeUnit = (typeof DATETIME_UNITS)[number];

export interface DatetimeRange {
  value: number | null;
  unit: DatetimeUnit;
}

// Most presets are "from X to now" (just a `from` fn); "Last year" is a fixed
// prior calendar year, so it needs its own `to` as well rather than `now`.
export interface DatePreset {
  label: string;
  range: DatetimeRange;
  from: (now: Date) => Date;
  to?: (now: Date) => Date;
  /**
   * Whether this range is finer than a day, and so needs a time to mean
   * anything. "Last 6 hours" does; "Last 7 days" doesn't, and emitting a time
   * for it would pin the range to whatever o'clock the button was pressed.
   */
  subDay?: boolean;
}

const CALENDAR_LABELS: Record<string, string> = {
  today: "Today",
  this_year: "This year",
  last_year: "Last year",
};

const UNIT_MINUTES: Record<string, number> = {
  minutes: 1,
  hours: 60,
  days: 1440,
  weeks: 10080,
  months: 43200,
  years: 525600,
};

const MAX_RANGE: DatetimeRange = { value: 5, unit: "years" };
const MAX_MINUTES = 5 * 525600;

export function isCalendarUnit(unit: DatetimeUnit): boolean {
  return Object.hasOwn(CALENDAR_LABELS, unit);
}

function rangeLabel({ value, unit }: DatetimeRange): string {
  if (isCalendarUnit(unit)) return CALENDAR_LABELS[unit];
  return `Last ${value} ${value === 1 ? unit.replace(/s$/, "") : unit}`;
}

export function preset(value: number | null, unit: DatetimeUnit): DatePreset {
  const range = { value, unit };
  const label = rangeLabel(range);
  const n = value ?? 0;
  switch (unit) {
    case "today":
      return { label, range, from: (now) => now };
    case "this_year":
      return { label, range, from: (now) => startOfYear(now) };
    case "last_year":
      return {
        label,
        range,
        from: (now) => startOfYear(subYears(now, 1)),
        to: (now) => endOfYear(subYears(now, 1)),
      };
    case "minutes":
      return { label, range, from: (now) => subMinutes(now, n), subDay: true };
    case "hours":
      return { label, range, from: (now) => subMinutes(now, n * 60), subDay: true };
    case "weeks":
      return { label, range, from: (now) => subDays(now, n * 7 - 1) };
    case "months":
      return { label, range, from: (now) => subMonths(now, n) };
    case "years":
      return { label, range, from: (now) => subYears(now, n) };
    default:
      return { label, range, from: (now) => subDays(now, n - 1) };
  }
}

const YEAR_TIER: DatePreset[] = [
  preset(90, "days"),
  preset(6, "months"),
  preset(12, "months"),
  preset(null, "this_year"),
  preset(null, "last_year"),
];

/** Day-granularity picks, for a range that carries no time of day. */
export const DATE_PRESETS: DatePreset[] = [preset(null, "today"), preset(7, "days"), preset(30, "days"), ...YEAR_TIER];

/** The same, plus the sub-day "last N minutes/hours" picks. */
export const TIME_PRESETS: DatePreset[] = [
  preset(15, "minutes"),
  preset(30, "minutes"),
  preset(1, "hours"),
  preset(3, "hours"),
  preset(6, "hours"),
  preset(12, "hours"),
  preset(24, "hours"),
  preset(7, "days"),
  preset(30, "days"),
  ...YEAR_TIER,
];

export const DEFAULT_RANGE: DatetimeRange = { value: 7, unit: "days" };
export const DEFAULT_PRESET: DatePreset = preset(DEFAULT_RANGE.value, DEFAULT_RANGE.unit);

export function resolvePreset(p: DatePreset, now: Date = new Date()): { from: string; to: string } {
  const fmt = p.subDay ? "yyyy-MM-dd HH:mm" : "yyyy-MM-dd";
  return { from: format(p.from(now), fmt), to: format(p.to ? p.to(now) : now, fmt) };
}

export function sameRange(a: DatetimeRange, b: DatetimeRange): boolean {
  return a.unit === b.unit && (isCalendarUnit(a.unit) || a.value === b.value);
}

// Reverse of resolvePreset: a from/to pair only carries an implied relative
// range if it happens to equal one of the quick picks resolved against now —
// a custom hand-typed range has no such preset to save as a dashboard default.
export function detectPresetRange(from: string, to: string, includeTime: boolean): DatetimeRange | null {
  const now = new Date();
  const candidates = includeTime ? TIME_PRESETS : DATE_PRESETS;
  const match = candidates.find((p) => {
    const resolved = resolvePreset(p, now);
    return resolved.from === from && resolved.to === to;
  });
  return match?.range ?? null;
}

export function presetForRange(range?: DatetimeRange | null): DatePreset | null {
  if (!range || !DATETIME_UNITS.includes(range.unit)) return null;
  const known =
    TIME_PRESETS.find((p) => sameRange(p.range, range)) ?? DATE_PRESETS.find((p) => sameRange(p.range, range));
  if (known) return known;
  if (isCalendarUnit(range.unit)) return preset(null, range.unit);
  const { value } = range;
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  if (value * UNIT_MINUTES[range.unit] > MAX_MINUTES) return preset(MAX_RANGE.value, MAX_RANGE.unit);
  return preset(value, range.unit);
}
