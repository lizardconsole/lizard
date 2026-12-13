import { toBoolean } from "@/lib/data/widgets";
import { parseCsvLine } from "@/lib/csv";
import { splitDateAndTime } from "@/lib/date";
import type { ColumnMeta } from "./use-table-meta";

interface BufferLikeValue {
  type?: string;
  data?: unknown[];
}

export function toInputValue(cm: ColumnMeta, v: unknown): string | string[] {
  if (v === null || v === undefined) return cm.widget === "tag" || cm.widget === "csv" ? [] : "";
  if (cm.widget === "csv") return parseCsvLine(String(v));
  if (cm.widget === "toggle") return toBoolean(v) ? "true" : "false";
  if (cm.widget === "json") return typeof v === "string" ? v : JSON.stringify(v, null, 2);
  if (cm.widget === "array") return JSON.stringify(Array.isArray(v) ? v : []);
  if (cm.widget === "tag") return Array.isArray(v) ? v.map(String) : [];
  if (cm.widget === "bytea") {
    const b = v as BufferLikeValue;
    if (b && b.type === "Buffer" && Array.isArray(b.data)) return `⬇ ${b.data.length} bytes`;
    return "";
  }
  if (cm.widget === "date" || cm.widget === "datetime") {
    if (typeof v !== "string") return "";
    const [date, time] = splitDateAndTime(v, { seconds: true });
    if (!date) return "";
    if (cm.widget === "date") return date;
    return `${date}T${time || "00:00:00"}`;
  }
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}
