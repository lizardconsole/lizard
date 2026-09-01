import { z } from "zod";

const MAX_DEFAULT_MINUTES = 5 * 365 * 24 * 60;

const UNIT_MINUTES: Record<string, number> = {
  minute: 1,
  hour: 60,
  day: 1440,
  week: 10080,
  month: 43200,
  year: 525600,
};

const CALENDAR_PRESETS: Record<string, string> = {
  today: "Today",
  this_year: "This year",
  last_year: "Last year",
};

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

export const datetimePlanSchema = z.object({
  value: z.number().nullable(),
  unit: z.enum(DATETIME_UNITS),
});

export const envelopeDatetimeSchema = z
  .object({
    value: z.number().nullable().catch(null),
    unit: z.string().nullable().catch(null),
  })
  .nullable()
  .catch(null);

export function normalizeDefaultRange(datetime: z.infer<typeof envelopeDatetimeSchema>): string | null {
  if (!datetime) return null;
  const key = (datetime.unit ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (Object.hasOwn(CALENDAR_PRESETS, key)) return CALENDAR_PRESETS[key];
  const { value } = datetime;
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  const singular = key.replace(/s$/, "");
  if (!Object.hasOwn(UNIT_MINUTES, singular)) return null;
  const perUnit = UNIT_MINUTES[singular];
  const minutes = Math.round(value * perUnit);
  if (minutes < 1) return null;
  return String(Math.min(minutes, MAX_DEFAULT_MINUTES));
}
