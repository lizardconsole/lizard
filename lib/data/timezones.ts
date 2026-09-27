import { format } from "date-fns";
import { TZDate } from "@date-fns/tz";

export interface TimezoneOption {
  value: string;
  label: string;
}

export const TIMEZONES = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Asia/Kolkata",
  "Asia/Tokyo",
  "Asia/Shanghai",
  "Asia/Dubai",
  "Australia/Sydney",
  "Pacific/Auckland",
];

export function getTimezoneOffset(tz: string): string {
  try {
    return format(new TZDate(new Date(), tz), "O");
  } catch {
    return "";
  }
}

export const tzOptions: TimezoneOption[] = TIMEZONES.map((tz) => {
  const offset = getTimezoneOffset(tz);
  const offsetStr = offset ? ` (${offset})` : "";
  return { value: tz, label: `${tz}${offsetStr}` };
});
