import "server-only";
import { ObjectId, Decimal128, Long, Int32, Binary, type Document } from "mongodb";
import { format } from "date-fns";
import { TZDate } from "@date-fns/tz";

const OBJECT_ID = /^[0-9a-f]{24}$/i;
const OTHER_ID =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+|\d{4}-\d{2}(?:-\d{2})?(?:[T ][\d:.]+Z?)?|[a-z]{0,8}[_-]?\d{2,})$/i;

export function isMongoId(value: unknown): value is string {
  return typeof value === "string" && OBJECT_ID.test(value);
}

export function objectIdLike(text: string): boolean {
  return isMongoId(text) || OTHER_ID.test(text);
}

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

export function shellLiteral(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (value instanceof ObjectId) return `ObjectId("${value.toHexString()}")`;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "null" : `ISODate("${value.toISOString()}")`;
  if (value instanceof Decimal128) return `NumberDecimal("${value.toString()}")`;
  if (value instanceof Long || typeof value === "bigint") return `NumberLong("${value.toString()}")`;
  if (value instanceof Int32) return `NumberInt(${value.valueOf()})`;
  if (value instanceof Binary) return JSON.stringify(value.toString("base64"));
  if (value instanceof RegExp) return value.toString();
  if (Array.isArray(value)) return `[${value.map(shellLiteral).join(", ")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(([key, val]) => `${JSON.stringify(key)}: ${shellLiteral(val)}`);
    return `{${entries.join(", ")}}`;
  }
  return JSON.stringify(value) ?? "null";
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
