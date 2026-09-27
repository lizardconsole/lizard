import { ObjectId, Decimal128, Long, Binary, type Document } from "mongodb";
import { format } from "date-fns";
import { TZDate } from "@date-fns/tz";

import { isMongoId } from "@/lib/utils";

function formatDateInZone(d: Date, timezone: string): string {
  return format(new TZDate(d, timezone), "yyyy-MM-dd'T'HH:mm:ss.SSSXXX");
}

export function serializeValue(v: unknown, timezone = "UTC"): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof ObjectId) return v.toString();
  if (v instanceof Date) return formatDateInZone(v, timezone);
  if (v instanceof Decimal128) return v.toString();
  if (v instanceof Long) return v.toString();
  if (v instanceof Binary) return v.toString("base64");
  if (Array.isArray(v)) return v.map((item) => serializeValue(item, timezone));
  if (typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      out[k] = serializeValue(val, timezone);
    }
    return out;
  }
  return v;
}

export function serializeDoc(doc: Document, timezone = "UTC"): Record<string, unknown> {
  return serializeValue(doc, timezone) as Record<string, unknown>;
}

export function coerceId(value: unknown): unknown {
  if (value instanceof ObjectId) return value;
  if (isMongoId(value)) return new ObjectId(value);
  return value;
}

export function coerceWriteValue(value: unknown, udtName: string | undefined): unknown {
  if (value === undefined || value === null) return null;
  const isTextLike = !udtName || ["text", "varchar", "char", "jsonb", "json"].includes(udtName);
  if (value === "" && !isTextLike) return null;
  switch (udtName) {
    case "objectid":
      return coerceId(value);
    case "timestamp":
    case "date":
      return typeof value === "string" || typeof value === "number" ? new Date(value) : value;
    case "int4":
    case "int8":
      return typeof value === "string" && value.trim() !== "" ? Math.trunc(Number(value)) : value;
    case "float8":
    case "numeric":
      return typeof value === "string" && value.trim() !== "" ? Number(value) : value;
    case "bool":
      if (typeof value === "boolean") return value;
      if (value === "true") return true;
      if (value === "false") return false;
      return value;
    default:
      return value;
  }
}
