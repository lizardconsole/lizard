import { quoteLiteral } from "@/lib/utils";

export function toDuckDBLiteral(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`Cannot send ${value} as a query parameter`);
    return String(value);
  }
  if (typeof value === "string") return quoteLiteral(value);
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error("Cannot send an invalid date as a query parameter");
    return `TIMESTAMPTZ ${quoteLiteral(value.toISOString())}`;
  }
  if (Array.isArray(value)) return `[${value.map(toDuckDBLiteral).join(", ")}]`;
  throw new Error(`Unsupported query parameter type: ${Object.prototype.toString.call(value)}`);
}
