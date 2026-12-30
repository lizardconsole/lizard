import {
  addDays,
  addHours,
  addMonths,
  addQuarters,
  addWeeks,
  addYears,
  endOfDay,
  endOfHour,
  endOfISOWeek,
  endOfMonth,
  endOfQuarter,
  endOfYear,
  format,
  isValid,
  parse,
  parseISO,
  startOfDay,
  startOfHour,
  startOfISOWeek,
  startOfMonth,
  startOfQuarter,
  startOfYear,
  subDays,
  subHours,
  subMinutes,
  subMonths,
  subWeeks,
  subYears,
} from "date-fns";
import { millisecondsInDay, millisecondsInHour, millisecondsInWeek } from "date-fns/constants";

const DATE_ONLY = "yyyy-MM-dd";

export function now(): string {
  return new Date().toISOString();
}

export interface SplitDateOptions {
  seconds?: boolean;
}

export function splitDateAndTime(value: string, options: SplitDateOptions = {}): [string, string] {
  const [date = "", time = ""] = value.trim().split(/[T ]/);
  return [date, time.slice(0, options.seconds ? 8 : 5)];
}

export function joinDateAndTime(date: string, time: string): string {
  if (!date) return "";
  return time ? `${date} ${time}` : date;
}

export function isDateOnly(value: unknown): boolean {
  return typeof value === "string" && isValid(parse(value.trim(), DATE_ONLY, new Date()));
}

export function nextDay(date: string): string {
  return format(addDays(parseISO(date.trim()), 1), DATE_ONLY);
}

export function dayStart(date: string): string {
  return format(parseISO(date.trim()), `${DATE_ONLY} 00:00:00`);
}

export function dayEnd(date: string): string {
  return format(parseISO(date.trim()), `${DATE_ONLY} 23:59:59`);
}

export const DATETIME_UNITS = ["minutes", "hours", "days", "weeks", "months", "years", "today", "this_year", "last_year"] as const;

export type DatetimeUnit = (typeof DATETIME_UNITS)[number];

export interface DatetimeRange {
  value?: number | undefined;
  unit: DatetimeUnit;
}

export interface TimeRange {
  from: string;
  to: string;
}

export type DatetimeDefault = DatetimeRange | TimeRange;

export function isRelativeDatetimeRange(value: DatetimeDefault): value is DatetimeRange {
  return "unit" in value;
}

export function toTimeRange(value: DatetimeDefault): TimeRange {
  if (!isRelativeDatetimeRange(value)) return value;
  if (value.unit === "today") return { from: "now/d", to: "now" };
  if (value.unit === "this_year") return { from: "now/y", to: "now" };
  if (value.unit === "last_year") return { from: "now-1y/y", to: "now-1y/y" };
  const suffix: Record<Exclude<DatetimeUnit, "today" | "this_year" | "last_year">, string> = {
    minutes: "m",
    hours: "h",
    days: "d",
    weeks: "w",
    months: "M",
    years: "y",
  };
  return { from: `now-${value.value}${suffix[value.unit]}`, to: "now" };
}

export function toCalendarTimeRange(value: DatetimeRange): TimeRange {
  if (value.unit === "today") return { from: "now/d", to: "now/d" };
  if (value.unit === "this_year") return { from: "now/y", to: "now/d" };
  if (value.unit === "last_year") return { from: "now-1y/y", to: "now-1y/y" };
  if (value.unit === "days") return { from: `now-${Math.max((value.value ?? 1) - 1, 0)}d/d`, to: "now/d" };
  if (value.unit === "weeks") return { from: `now-${Math.max((value.value ?? 1) * 7 - 1, 0)}d/d`, to: "now/d" };
  const suffix = value.unit === "months" ? "M" : "y";
  return { from: `now-${value.value}${suffix}/d`, to: "now/d" };
}

export function toDatetimeRange(value: TimeRange): DatetimeRange | null {
  if (value.from === "now/d" && value.to === "now") return { unit: "today" };
  if (value.from === "now/y" && value.to === "now") return { unit: "this_year" };
  if (value.from === "now-1y/y" && value.to === "now-1y/y") return { unit: "last_year" };
  if (value.to !== "now") return null;
  const match = /^now-(\d+)([mhdwMy])$/.exec(value.from);
  if (!match) return null;
  const units: Record<string, DatetimeUnit> = {
    m: "minutes",
    h: "hours",
    d: "days",
    w: "weeks",
    M: "months",
    y: "years",
  };
  const unit = units[match[2] ?? ""];
  return unit ? { value: Number(match[1]), unit } : null;
}

const DATE_MATH = /^now(?:-(\d+)([mhdwMy]))?(?:\/(d|y))?$/;

export function isDateMath(value: string): boolean {
  return DATE_MATH.test(value);
}

export function resolveTimeRange(range: TimeRange, now: Date = new Date()): TimeRange {
  return {
    from: resolveDateMath(range.from, false, now),
    to: resolveDateMath(range.to, true, now),
  };
}

function resolveDateMath(value: string, roundUp: boolean, now: Date): string {
  const match = DATE_MATH.exec(value);
  if (!match) return value;
  const amount = Number(match[1] ?? 0);
  const unit = match[2];
  const rounding = match[3];
  let resolved = now;
  if (unit === "m") resolved = subMinutes(resolved, amount);
  if (unit === "h") resolved = subHours(resolved, amount);
  if (unit === "d") resolved = subDays(resolved, amount);
  if (unit === "w") resolved = subWeeks(resolved, amount);
  if (unit === "M") resolved = subMonths(resolved, amount);
  if (unit === "y") resolved = subYears(resolved, amount);
  if (rounding === "d") resolved = roundUp ? endOfDay(resolved) : startOfDay(resolved);
  if (rounding === "y") resolved = roundUp ? endOfYear(resolved) : startOfYear(resolved);
  return format(resolved, rounding ? DATE_ONLY : "yyyy-MM-dd HH:mm");
}

export function resolveMoment(value: string, now: Date = new Date()): string {
  return resolveDateMath(value, false, now);
}

export function parseDate(value: string): Date {
  const date = new Date(value);
  if (!isValid(date)) throw new Error(`"${value}" is not a date`);
  return date;
}

export function rangeLowerBound(value: string): string {
  return isDateOnly(value) ? dayStart(value) : value;
}

export function rangeUpperBound(value: string): string {
  return isDateOnly(value) ? dayEnd(value) : value;
}

interface CalendarUnit {
  add(date: Date, amount: number): Date;
  start(date: Date): Date;
  end(date: Date): Date;
}

const CALENDAR_UNITS = new Map<string, CalendarUnit>([
  ["hour", { add: addHours, start: startOfHour, end: endOfHour }],
  ["day", { add: addDays, start: startOfDay, end: endOfDay }],
  ["week", { add: addWeeks, start: startOfISOWeek, end: endOfISOWeek }],
  ["month", { add: addMonths, start: startOfMonth, end: endOfMonth }],
  ["quarter", { add: addQuarters, start: startOfQuarter, end: endOfQuarter }],
  ["year", { add: addYears, start: startOfYear, end: endOfYear }],
]);

function calendarUnit(name: string): CalendarUnit {
  const unit = CALENDAR_UNITS.get(name);
  if (!unit) throw new Error(`"${name}" is not a date unit, use ${[...CALENDAR_UNITS.keys()].join(", ")}`);
  return unit;
}

export function startOfUnit(date: Date, name: string, shift: number): Date {
  const unit = calendarUnit(name);
  return unit.start(unit.add(date, shift));
}

export function endOfUnit(date: Date, name: string, shift: number): Date {
  const unit = calendarUnit(name);
  return unit.end(unit.add(date, shift));
}

export interface RangeDates {
  from?: Date;
  to?: Date;
}

export function rangeDates(value: TimeRange): RangeDates {
  const range = resolveTimeRange(value);
  const dates: RangeDates = {};
  if (range.from) dates.from = parseDate(rangeLowerBound(range.from));
  if (range.to) dates.to = parseDate(rangeUpperBound(range.to));
  return dates;
}

interface IntervalStep {
  max: number;
  unit: string;
}

const INTERVAL_STEPS: IntervalStep[] = [
  { max: 2 * millisecondsInHour, unit: "minute" },
  { max: 4 * millisecondsInDay, unit: "hour" },
  { max: 120 * millisecondsInDay, unit: "day" },
  { max: 104 * millisecondsInWeek, unit: "week" },
  { max: 3650 * millisecondsInDay, unit: "month" },
];

export function intervalUnit(from: Date, to: Date): string {
  const span = to.getTime() - from.getTime();
  return INTERVAL_STEPS.find((step) => span <= step.max)?.unit ?? "year";
}

export function withoutTime(value: string): string {
  if (value === "now") return "now/d";
  if (isDateMath(value)) return value;
  return splitDateAndTime(value)[0];
}

export interface DatePreset {
  label: string;
  range: DatetimeRange;
  from(now: Date): Date;
  to?(now: Date): Date;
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
  if (isCalendarUnit(unit)) return CALENDAR_LABELS[unit] ?? unit;
  return `Last ${value} ${value === 1 ? unit.replace(/s$/, "") : unit}`;
}

export function preset(value: number | undefined, unit: DatetimeUnit): DatePreset {
  const range: DatetimeRange = { value, unit };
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
  preset(3, "months"),
  preset(6, "months"),
  preset(12, "months"),
  preset(undefined, "this_year"),
  preset(undefined, "last_year"),
];

export const DATE_PRESETS: DatePreset[] = [
  preset(undefined, "today"),
  preset(2, "days"),
  preset(7, "days"),
  preset(14, "days"),
  preset(30, "days"),
  ...YEAR_TIER,
];

export const TIME_PRESETS: DatePreset[] = [
  preset(5, "minutes"),
  preset(15, "minutes"),
  preset(30, "minutes"),
  preset(1, "hours"),
  preset(3, "hours"),
  preset(6, "hours"),
  preset(12, "hours"),
  preset(24, "hours"),
  preset(2, "days"),
  preset(7, "days"),
  preset(14, "days"),
  preset(30, "days"),
  ...YEAR_TIER,
];

export interface MomentPreset {
  label: string;
  value: string;
}

const CALENDAR_MOMENT_LABELS: Record<string, string> = {
  today: "Today",
  this_year: "Start of this year",
  last_year: "Start of last year",
};

function momentPreset({ range }: DatePreset): MomentPreset {
  const { value, unit } = range;
  const { from } = toTimeRange(range);
  if (isCalendarUnit(unit)) return { label: CALENDAR_MOMENT_LABELS[unit] ?? unit, value: from };
  return { label: `${value} ${value === 1 ? unit.replace(/s$/, "") : unit} ago`, value: from };
}

function dayPreset(preset: DatePreset): MomentPreset {
  const { label, value } = momentPreset(preset);
  return { label, value: isCalendarUnit(preset.range.unit) ? value : `${value}/d` };
}

export const DAY_PRESETS: MomentPreset[] = DATE_PRESETS.map(dayPreset).toSpliced(1, 0, { label: "Yesterday", value: "now-1d/d" });

export const MOMENT_PRESETS: MomentPreset[] = [{ label: "Now", value: "now" }, ...TIME_PRESETS.map(momentPreset)];

export function momentLabel(value: string): string {
  return [...MOMENT_PRESETS, ...DAY_PRESETS].find((preset) => preset.value === value)?.label ?? value;
}

export const DEFAULT_RANGE: DatetimeRange = { value: 7, unit: "days" };
export const DEFAULT_PRESET: DatePreset = preset(DEFAULT_RANGE.value, DEFAULT_RANGE.unit);

export function resolvePreset(p: DatePreset, now: Date = new Date()): TimeRange {
  const fmt = p.subDay ? "yyyy-MM-dd HH:mm" : DATE_ONLY;
  return { from: format(p.from(now), fmt), to: format(p.to ? p.to(now) : now, fmt) };
}

export function sameRange(a: DatetimeRange, b: DatetimeRange): boolean {
  return a.unit === b.unit && (isCalendarUnit(a.unit) || a.value === b.value);
}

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
  const known = TIME_PRESETS.find((p) => sameRange(p.range, range)) ?? DATE_PRESETS.find((p) => sameRange(p.range, range));
  if (known) return known;
  if (isCalendarUnit(range.unit)) return preset(undefined, range.unit);
  const { value } = range;
  if (value === undefined || !Number.isFinite(value) || value <= 0) return null;
  if (value * (UNIT_MINUTES[range.unit] ?? 0) > MAX_MINUTES) return preset(MAX_RANGE.value, MAX_RANGE.unit);
  return preset(value, range.unit);
}

export function timeRangeLabel(range: TimeRange): string | null {
  const calendarPreset = DATE_PRESETS.find((preset) => {
    const candidate = toCalendarTimeRange(preset.range);
    return candidate.from === range.from && candidate.to === range.to;
  });
  if (calendarPreset) return calendarPreset.label;
  const relative = toDatetimeRange(range);
  return relative ? rangeLabel(relative) : null;
}
