import type { TableInfo } from "@/lib/types";
import type { FilterCondition, Combinator } from "@/lib/data/filters";
import { coerceId } from "@/lib/mongo";
import { isPresent } from "@/lib/utils";
import { findColumn, hasColumn } from "@/lib/introspect/heuristics";

type MongoFilter = Record<string, unknown>;

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function coerceValue(table: TableInfo, column: string, value: unknown): unknown {
  const col = findColumn(table, column);
  const udt = col?.udtName;
  if (udt === "objectid") return coerceId(value);
  if (column === "_id" && !col) return coerceId(value);
  if (udt === "timestamp" || udt === "date") {
    return typeof value === "string" || typeof value === "number" ? new Date(value) : value;
  }
  if ((udt === "int4" || udt === "int8") && typeof value === "string" && value.trim() !== "") {
    return Math.trunc(Number(value));
  }
  if ((udt === "float8" || udt === "numeric") && typeof value === "string" && value.trim() !== "") {
    return Number(value);
  }
  if (udt === "bool") {
    if (typeof value === "boolean") return value;
    if (value === "true") return true;
    if (value === "false") return false;
  }
  return value;
}

import { isComplete } from "@/lib/data/filters";

const NEVER_MATCH: MongoFilter = { _id: { $exists: false } };

function flattenContainment(prefix: string, value: unknown, out: MongoFilter): void {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      flattenContainment(`${prefix}.${key}`, v, out);
    }
    return;
  }
  out[prefix] = value;
}

function conditionToMongo(table: TableInfo, f: FilterCondition): MongoFilter | null {
  if (!hasColumn(table, f.column)) return null;
  if (!isComplete(f)) return null;
  const col = f.column;
  const val = (v: unknown = f.value) => coerceValue(table, col, v);

  switch (f.op) {
    case "eq":
      return { [col]: val() };
    case "neq":
      return { [col]: { $ne: val() } };
    case "gt":
      return { [col]: { $gt: val() } };
    case "gte":
      return { [col]: { $gte: val() } };
    case "lt":
      return { [col]: { $lt: val() } };
    case "lte":
      return { [col]: { $lte: val() } };
    case "between":
      return { [col]: { $gte: val(f.value), $lte: val(f.value2) } };
    case "in":
      return { [col]: { $in: (f.values ?? []).map((v) => val(v)) } };
    case "contains":
      return { [col]: { $regex: escapeRegex(String(f.value)), $options: "i" } };
    case "ncontains":
      return { [col]: { $not: new RegExp(escapeRegex(String(f.value)), "i") } };
    case "startswith":
      return { [col]: { $regex: `^${escapeRegex(String(f.value))}`, $options: "i" } };
    case "endswith":
      return { [col]: { $regex: `${escapeRegex(String(f.value))}$`, $options: "i" } };
    case "regex":
      return { [col]: { $regex: String(f.value), $options: "i" } };
    case "null":
      return { [col]: null };
    case "notnull":
      return { [col]: { $ne: null } };
    case "empty":
      return { $or: [{ [col]: null }, { [col]: "" }] };
    case "nempty":
      return { [col]: { $nin: [null, ""] } };
    case "arraycontains":
      return { [col]: { $all: (f.values ?? []).map((v) => val(v)) } };
    case "arrayoverlap":
      return { [col]: { $in: (f.values ?? []).map((v) => val(v)) } };
    case "jsonbcontains": {
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(f.value));
      } catch {
        return NEVER_MATCH;
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return NEVER_MATCH;
      const out: MongoFilter = {};
      flattenContainment(col, parsed, out);
      return out;
    }
    default:
      return null;
  }
}

export function buildMongoFilter(table: TableInfo, conditions: FilterCondition[], combinator: Combinator): MongoFilter {
  const parts = conditions.map((c) => conditionToMongo(table, c)).filter(isPresent);
  if (parts.length === 0) return {};
  if (parts.length === 1 && parts[0]) return parts[0];
  return combinator === "or" ? { $or: parts } : { $and: parts };
}

export function andFilters(...parts: (MongoFilter | null)[]): MongoFilter {
  const present = parts.filter((p): p is MongoFilter => p != null && Object.keys(p).length > 0);
  if (present.length === 0) return {};
  if (present.length === 1 && present[0]) return present[0];
  return { $and: present };
}
