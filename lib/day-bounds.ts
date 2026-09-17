import { addDays, format, isValid, parse, parseISO } from "date-fns";

const DATE_ONLY = "yyyy-MM-dd";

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
