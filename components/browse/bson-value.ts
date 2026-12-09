export type BsonKind =
  | "objectId"
  | "date"
  | "int"
  | "long"
  | "double"
  | "decimal"
  | "binary"
  | "uuid"
  | "regex"
  | "timestamp"
  | "code"
  | "minKey"
  | "maxKey"
  | "number"
  | "string"
  | "boolean"
  | "null";

export interface BsonScalar {
  kind: BsonKind;
  text: string;
}

export const BSON_KIND_LABELS: Record<BsonKind, string> = {
  objectId: "ObjectId",
  date: "Date",
  int: "Int32",
  long: "Int64",
  double: "Double",
  decimal: "Decimal128",
  binary: "Binary",
  uuid: "UUID",
  regex: "RegExp",
  timestamp: "Timestamp",
  code: "Code",
  minKey: "MinKey",
  maxKey: "MaxKey",
  number: "Number",
  string: "String",
  boolean: "Boolean",
  null: "Null",
};

const UUID_SUBTYPES = new Set(["03", "04"]);
const MAX_BINARY_PREVIEW = 48;

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function wrapped(value: unknown, key: string): unknown {
  if (!isObject(value)) return undefined;
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0] === key ? value[key] : undefined;
}

function dateMillis(raw: unknown): number | null {
  if (typeof raw === "string") {
    const ms = Date.parse(raw);
    return Number.isNaN(ms) ? null : ms;
  }
  const long = wrapped(raw, "$numberLong");
  if (typeof long === "string") {
    const ms = Number(long);
    return Number.isFinite(ms) ? ms : null;
  }
  return typeof raw === "number" ? raw : null;
}

function base64ToHex(base64: string): string {
  let hex = "";
  for (const ch of atob(base64)) hex += ch.charCodeAt(0).toString(16).padStart(2, "0");
  return hex;
}

function uuidText(base64: string): string | null {
  const hex = base64ToHex(base64);
  if (hex.length !== 32) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function binaryScalar(raw: unknown): BsonScalar | null {
  if (!isObject(raw) || typeof raw.base64 !== "string") return null;
  const subType = typeof raw.subType === "string" ? raw.subType.padStart(2, "0") : "00";
  const uuid = UUID_SUBTYPES.has(subType) ? uuidText(raw.base64) : null;
  if (uuid) return { kind: "uuid", text: `UUID('${uuid}')` };
  const preview = raw.base64.length > MAX_BINARY_PREVIEW ? `${raw.base64.slice(0, MAX_BINARY_PREVIEW)}…` : raw.base64;
  return { kind: "binary", text: `Binary('${preview}', ${Number.parseInt(subType, 16)})` };
}

function wrapperScalar(value: Json): BsonScalar | null {
  const [key] = Object.keys(value);
  const raw = key === undefined ? undefined : value[key];
  switch (key) {
    case "$oid":
      return typeof raw === "string" ? { kind: "objectId", text: `ObjectId('${raw}')` } : null;
    case "$date": {
      const ms = dateMillis(raw);
      if (ms === null) return null;
      const date = new Date(ms);
      return { kind: "date", text: Number.isNaN(date.getTime()) ? String(ms) : date.toISOString() };
    }
    case "$numberInt":
      return typeof raw === "string" ? { kind: "int", text: raw } : null;
    case "$numberLong":
      return typeof raw === "string" ? { kind: "long", text: raw } : null;
    case "$numberDouble":
      return typeof raw === "string" ? { kind: "double", text: raw } : null;
    case "$numberDecimal":
      return typeof raw === "string" ? { kind: "decimal", text: raw } : null;
    case "$binary":
      return binaryScalar(raw);
    case "$uuid":
      return typeof raw === "string" ? { kind: "uuid", text: `UUID('${raw}')` } : null;
    case "$regularExpression":
      return isObject(raw) && typeof raw.pattern === "string"
        ? { kind: "regex", text: `/${raw.pattern}/${typeof raw.options === "string" ? raw.options : ""}` }
        : null;
    case "$timestamp":
      return isObject(raw) ? { kind: "timestamp", text: `Timestamp({ t: ${String(raw.t)}, i: ${String(raw.i)} })` } : null;
    case "$code":
      return typeof raw === "string" ? { kind: "code", text: raw } : null;
    case "$symbol":
      return typeof raw === "string" ? { kind: "string", text: raw } : null;
    case "$minKey":
      return { kind: "minKey", text: "MinKey()" };
    case "$maxKey":
      return { kind: "maxKey", text: "MaxKey()" };
    case "$undefined":
      return { kind: "null", text: "undefined" };
    default:
      return null;
  }
}

export function bsonScalar(value: unknown, ejson: boolean): BsonScalar | null {
  if (value === null || value === undefined) return { kind: "null", text: "null" };
  if (typeof value === "string") return { kind: "string", text: value };
  if (typeof value === "boolean") return { kind: "boolean", text: String(value) };
  if (typeof value === "number") return { kind: "number", text: String(value) };
  if (ejson && isObject(value)) return wrapperScalar(value);
  return null;
}

export function isContainer(value: unknown, ejson: boolean): value is Json | unknown[] {
  return Array.isArray(value) || (isObject(value) && bsonScalar(value, ejson) === null);
}

export function containerEntries(value: Json | unknown[]): [string, unknown][] {
  return Array.isArray(value) ? value.map((v, i) => [String(i), v]) : Object.entries(value);
}

export function childPath(parent: string, key: string, parentIsArray: boolean): string {
  if (parentIsArray) return parent;
  return parent ? `${parent}.${key}` : key;
}

function relaxedNumber(raw: unknown, fallback: Json): unknown {
  if (typeof raw !== "string") return fallback;
  const n = keyNumber(raw);
  return typeof n === "number" ? n : fallback;
}

export function toRelaxed(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toRelaxed);
  if (!isObject(value)) return value;
  const [key] = Object.keys(value);
  if (Object.keys(value).length === 1 && key !== undefined) {
    const raw = value[key];
    if (key === "$numberInt" || key === "$numberLong" || key === "$numberDouble") return relaxedNumber(raw, value);
    if (key === "$date") {
      const ms = dateMillis(raw);
      const date = ms === null ? null : new Date(ms);
      return date && !Number.isNaN(date.getTime()) ? { $date: date.toISOString() } : value;
    }
    if (key.startsWith("$")) return value;
  }
  const out: Json = {};
  for (const [k, v] of Object.entries(value)) out[k] = toRelaxed(v);
  return out;
}

function wrappedString(value: unknown, key: string): string | undefined {
  const raw = wrapped(value, key);
  return typeof raw === "string" ? raw : undefined;
}

function keyNumber(text: string): number | string {
  const n = Number(text);
  return Number.isFinite(n) && (!Number.isInteger(n) || Number.isSafeInteger(n)) ? n : text;
}

export function keyValue(value: unknown): unknown {
  const oid = wrappedString(value, "$oid");
  if (oid !== undefined) return oid;
  const number = wrappedString(value, "$numberInt") ?? wrappedString(value, "$numberDouble") ?? wrappedString(value, "$numberLong");
  if (number !== undefined) return keyNumber(number);
  const decimal = wrappedString(value, "$numberDecimal");
  if (decimal !== undefined) return decimal;
  const binary = wrapped(value, "$binary");
  if (isObject(binary) && typeof binary.base64 === "string") return binary.base64;
  const relaxed = toRelaxed(value);
  return wrappedString(relaxed, "$date") ?? relaxed;
}

export function maskPaths(
  value: unknown,
  paths: ReadonlySet<string>,
  mask: (original: unknown) => unknown,
  ejson: boolean,
  path = "",
): unknown {
  if (paths.size === 0) return value;
  if (path && paths.has(path)) return mask(value);
  if (!isContainer(value, ejson)) return value;
  if (Array.isArray(value)) return value.map((v) => maskPaths(v, paths, mask, ejson, path));
  const out: Json = {};
  for (const [k, v] of Object.entries(value)) out[k] = maskPaths(v, paths, mask, ejson, childPath(path, k, false));
  return out;
}
