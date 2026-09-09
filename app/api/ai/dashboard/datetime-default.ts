import { z } from "zod";
import { DATETIME_UNITS, isCalendarUnit, type DatetimeRange, type DatetimeUnit } from "@/lib/date-presets";
import { nullable } from "../nullable";

export const datetimePlanSchema = z.object({
  value: nullable(z.number()),
  unit: z.enum(DATETIME_UNITS),
});

export const envelopeDatetimeSchema = z
  .object({
    value: z.number().nullable().catch(null),
    unit: z.string().nullable().catch(null),
  })
  .nullable()
  .catch(null);

function normalizeUnit(unit: string | null): DatetimeUnit | null {
  const key = (unit ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const match = DATETIME_UNITS.find((u) => u === key || u === `${key}s`);
  return match ?? null;
}

export function normalizeDefaultRange(datetime: z.infer<typeof envelopeDatetimeSchema>): DatetimeRange | null {
  if (!datetime) return null;
  const unit = normalizeUnit(datetime.unit);
  if (!unit) return null;
  if (isCalendarUnit(unit)) return { value: null, unit };
  const { value } = datetime;
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  return { value: Math.round(value), unit };
}
