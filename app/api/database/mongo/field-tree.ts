import { Binary, Decimal128, Int32, Long, ObjectId, type Document } from "mongodb";
import type { ColumnInfo, ConnectionConfig, TableInfo } from "@/lib/types";
import { MONGO_MAX_DISTINCT_CHILD_KEYS } from "@/config";
import { getMongoDb, READ_MAX_TIME_MS } from "./client";
import { serializeDoc } from "./bson";
import { sampleDocuments } from "./introspect";

export const FIELD_TREE_DEFAULT_DEPTH = 2;
export const FIELD_TREE_MAX_DEPTH = 5;
const MAX_FIELDS = 400;

interface FieldStats {
  path: string;
  types: Map<string, number>;
  docs: number;
  arrayLengths: number[];
  deeper: boolean;
}

function typeName(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (value instanceof ObjectId) return "objectid";
  if (value instanceof Date) return "date";
  if (value instanceof Decimal128) return "decimal";
  if (value instanceof Long) return "long";
  if (value instanceof Int32) return "int";
  if (value instanceof Binary) return "binary";
  if (value instanceof RegExp) return "regex";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "int" : "double";
  if (typeof value === "object") return "object";
  return typeof value;
}

function isDocument(value: unknown): value is Document {
  return typeName(value) === "object";
}

class FieldCollector {
  readonly #fields = new Map<string, FieldStats>();
  readonly #children = new Map<string, Set<string>>();
  readonly #depth: number;
  #seenInDoc = new Set<string>();

  constructor(depth: number) {
    this.#depth = depth;
  }

  get fields(): FieldStats[] {
    return [...this.#fields.values()];
  }

  addDocument(doc: Document): void {
    this.#seenInDoc = new Set();
    this.#walkObject(doc, "", 1);
  }

  #stats(path: string): FieldStats {
    let stats = this.#fields.get(path);
    if (!stats) {
      stats = { path, types: new Map(), docs: 0, arrayLengths: [], deeper: false };
      this.#fields.set(path, stats);
    }
    return stats;
  }

  #admitChild(parent: string, key: string): boolean {
    let keys = this.#children.get(parent);
    if (!keys) {
      keys = new Set();
      this.#children.set(parent, keys);
    }
    if (keys.has(key)) return true;
    if (keys.size >= MONGO_MAX_DISTINCT_CHILD_KEYS) return false;
    keys.add(key);
    return true;
  }

  #walkObject(doc: Document, prefix: string, level: number): void {
    for (const [key, value] of Object.entries(doc)) {
      if (!this.#admitChild(prefix, key)) continue;
      this.#record(prefix ? `${prefix}.${key}` : key, value, level);
    }
  }

  #count(stats: FieldStats, type: string): void {
    stats.types.set(type, (stats.types.get(type) ?? 0) + 1);
  }

  #descend(stats: FieldStats, value: Document, path: string, level: number): void {
    if (level >= this.#depth) stats.deeper = true;
    else this.#walkObject(value, path, level + 1);
  }

  #record(path: string, value: unknown, level: number): void {
    const stats = this.#stats(path);
    if (!this.#seenInDoc.has(path)) {
      this.#seenInDoc.add(path);
      stats.docs += 1;
    }
    if (!Array.isArray(value)) {
      this.#count(stats, typeName(value));
      if (isDocument(value)) this.#descend(stats, value, path, level);
      return;
    }
    stats.arrayLengths.push(value.length);
    this.#count(stats, value.length ? `array<${[...new Set(value.map(typeName))].sort().join("|")}>` : EMPTY_ARRAY);
    for (const item of value) {
      if (isDocument(item)) this.#descend(stats, item, `${path}[]`, level);
    }
  }
}

const EMPTY_ARRAY = "array<empty>";

function describeTypes(types: Map<string, number>): string {
  const all = [...types].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  const ranked = all.some((t) => t.startsWith("array<") && t !== EMPTY_ARRAY) ? all.filter((t) => t !== EMPTY_ARRAY) : all;
  const real = ranked.filter((t) => t !== "null");
  if (real.length === 0) return "null";
  return ranked.includes("null") ? `${real.join("|")}|null` : real.join("|");
}

function average(values: number[]): string {
  const mean = values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
  return mean >= 10 ? String(Math.round(mean)) : mean.toFixed(1).replace(/\.0$/, "");
}

function fieldNote(field: FieldStats, total: number, depth: number): string {
  const bits = [`${Math.round((field.docs / total) * 100)}%`];
  if (field.arrayLengths.length) bits.push(`avg ${average(field.arrayLengths)} items`);
  if (field.deeper) bits.push(`more fields at depth ${Math.min(depth + 1, FIELD_TREE_MAX_DEPTH)}`);
  return bits.join(", ");
}

function column(name: string, type: string, note: string, ordinal: number): ColumnInfo {
  return {
    name,
    dataType: type,
    udtName: type,
    nullable: name !== "_id",
    default: null,
    isGenerated: false,
    ordinal,
    comment: note,
    enumValues: null,
    enumSchema: null,
    arrayElementEnumSchema: null,
    maxLength: null,
    numeric: null,
  };
}

function parentPath(path: string): string | undefined {
  const cut = path.lastIndexOf(".");
  if (cut === -1) return undefined;
  const parent = path.slice(0, cut);
  return parent.endsWith("[]") ? parent.slice(0, -2) : parent;
}

function treeOrder(fields: FieldStats[]): FieldStats[] {
  const children = Map.groupBy(fields, (f) => parentPath(f.path) ?? "");
  const ordered: FieldStats[] = [];
  function visit(parent: string): void {
    for (const field of children.get(parent) ?? []) {
      ordered.push(field);
      visit(field.path);
    }
  }
  visit("");
  return ordered;
}

export function collectionFieldColumns(docs: Document[], depth: number): ColumnInfo[] {
  const collector = new FieldCollector(depth);
  for (const doc of docs) collector.addDocument(doc);
  const total = Math.max(1, docs.length);
  return treeOrder(collector.fields)
    .slice(0, MAX_FIELDS)
    .map((field, i) => column(field.path, describeTypes(field.types), fieldNote(field, total, depth), i + 1));
}

export function collectionFieldTable(table: TableInfo, docs: Document[], depth: number): TableInfo {
  const sampled = `${docs.length} docs sampled, depth ${depth} of ${FIELD_TREE_MAX_DEPTH}; field notes = % of sampled docs that have it`;
  return {
    ...table,
    comment: docs.length === 0 ? "empty collection — no fields to show" : sampled,
    columns: collectionFieldColumns(docs, depth),
    foreignKeys: [],
    uniqueConstraints: [],
    checkConstraints: [],
  };
}

export async function sampleCollection(conn: ConnectionConfig, collection: string): Promise<Document[]> {
  const db = await getMongoDb(conn, "read");
  return sampleDocuments(db.collection(collection), "table");
}

export interface PreviewDocumentsOptions {
  columns: string[] | undefined;
  limit: number;
  skip: number;
  signal: AbortSignal;
}

export async function previewDocuments(
  conn: ConnectionConfig,
  collection: string,
  { columns, limit, skip, signal }: PreviewDocumentsOptions,
): Promise<Record<string, unknown>[]> {
  const db = await getMongoDb(conn, "read");
  const projection = columns?.length ? Object.fromEntries(columns.map((c) => [c, 1])) : undefined;
  const docs = await db
    .collection(collection)
    .find({}, { ...(projection && { projection }), skip, limit, maxTimeMS: READ_MAX_TIME_MS, signal })
    .toArray();
  return docs.map((doc) => serializeDoc(doc));
}
