import type { ConnectionCatalog, ConnectionConfig, ColumnInfo, IndexInfo, TableInfo } from "@/lib/types";
import { ROW_ESTIMATE_UNKNOWN } from "@/lib/row-estimate";
import { leadingIndexColumns } from "@/lib/introspect/heuristics";
import { ObjectId, Decimal128, Long, type Document } from "mongodb";
import { getMongoDb, READ_MAX_TIME_MS } from "./client";
import { mapWithConcurrency } from "@/lib/concurrency";
import { MONGO_COLLECTION_INTROSPECT_CONCURRENCY, MONGO_MAX_DISTINCT_CHILD_KEYS } from "@/config";

const SAMPLE_SIZE = 100;

export async function introspectMongo(conn: ConnectionConfig): Promise<ConnectionCatalog> {
  const db = await getMongoDb(conn, "read");
  const dbName = conn.database;

  const collections = await db.listCollections({}, { nameOnly: false }).toArray();
  const wanted = collections.filter((coll) => !(coll.name as string).startsWith("system."));

  const tables = await mapWithConcurrency(wanted, MONGO_COLLECTION_INTROSPECT_CONCURRENCY, (coll) =>
    introspectCollection(db, dbName, coll.name as string, coll.type === "view" ? "view" : "table"),
  );

  tables.sort((a, b) => a.name.localeCompare(b.name));

  return {
    connectionId: conn.id,
    connectionName: conn.name,
    engine: conn.engine,
    database: dbName,
    schemas: [{ name: dbName, tables }],
    fetchedAt: new Date().toISOString(),
  };
}

async function introspectCollection(
  db: Awaited<ReturnType<typeof getMongoDb>>,
  schema: string,
  name: string,
  kind: "table" | "view",
): Promise<TableInfo> {
  const coll = db.collection(name);

  const [docs, rowEstimate, indexes] = await Promise.all([
    sampleDocuments(coll, kind),
    estimateRowCount(coll, kind),
    listIndexes(coll),
  ]);

  const columns = inferColumns(docs);

  return {
    schema,
    name,
    kind,
    comment: null,
    rowEstimate,
    columns,
    primaryKey: ["_id"],
    foreignKeys: [],
    uniqueConstraints: [],
    checkConstraints: [],
    indexedColumns: leadingIndexColumns(indexes),
    indexes,
  };
}

type MongoCollection = ReturnType<Awaited<ReturnType<typeof getMongoDb>>["collection"]>;

async function sampleDocuments(coll: MongoCollection, kind: "table" | "view"): Promise<Document[]> {
  try {
    return kind === "view"
      ? await coll.find({}, { limit: SAMPLE_SIZE, maxTimeMS: READ_MAX_TIME_MS }).toArray()
      : await coll.aggregate([{ $sample: { size: SAMPLE_SIZE } }], { maxTimeMS: READ_MAX_TIME_MS }).toArray();
  } catch {
    return coll.find({}, { limit: SAMPLE_SIZE, maxTimeMS: READ_MAX_TIME_MS }).toArray();
  }
}

async function estimateRowCount(coll: MongoCollection, kind: "table" | "view"): Promise<number> {
  if (kind === "view") return 0;
  try {
    return await coll.estimatedDocumentCount({ maxTimeMS: READ_MAX_TIME_MS });
  } catch {
    return ROW_ESTIMATE_UNKNOWN;
  }
}

async function listIndexes(coll: MongoCollection): Promise<IndexInfo[]> {
  try {
    const raw = await coll.indexes();
    return raw
      .map((idx) => ({ idx, keys: Object.keys(idx.key ?? {}) }))
      .filter(({ keys }) => keys.length > 0)
      .map(({ idx, keys }) => ({
        name: idx.name ?? keys.join("_"),
        columns: keys.map((k) => k.split(".")[0] ?? k),
        unique: idx.unique === true,
        primary: idx.name === "_id_",
        method: typeof idx.key?.[keys[0] ?? ""] === "string" ? String(idx.key[keys[0] ?? ""]) : "btree",
        partial: idx.partialFilterExpression !== undefined,
      }));
  } catch {
    return [{ name: "_id_", columns: ["_id"], unique: true, primary: true, method: "btree", partial: false }];
  }
}

interface FieldAcc {
  udtCounts: Map<string, number>;
  seen: number;
  firstOrdinal: number;
  firstDepth: number;
}

function isPlainDocument(value: unknown): value is Document {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    !("_bsontype" in value)
  );
}

const MAX_NESTED_DEPTH = 4;

export function inferColumns(docs: Document[]): ColumnInfo[] {
  const fields = new Map<string, FieldAcc>();
  const childKeysByParent = new Map<string, Set<string>>();
  let ordinalCounter = 0;

  function walk(doc: Document, prefix: string, depth: number): void {
    let childKeys = prefix ? childKeysByParent.get(prefix) : undefined;
    if (prefix && !childKeys) {
      childKeys = new Set();
      childKeysByParent.set(prefix, childKeys);
    }

    for (const [key, value] of Object.entries(doc)) {
      if (childKeys && !childKeys.has(key)) {
        if (childKeys.size >= MONGO_MAX_DISTINCT_CHILD_KEYS) continue;
        childKeys.add(key);
      }

      const path = prefix ? `${prefix}.${key}` : key;
      let acc = fields.get(path);
      if (!acc) {
        acc = { udtCounts: new Map(), seen: 0, firstOrdinal: ordinalCounter++, firstDepth: depth };
        fields.set(path, acc);
      }
      if (value === null || value === undefined) continue;
      acc.seen++;
      const udt = inferUdt(value);
      acc.udtCounts.set(udt, (acc.udtCounts.get(udt) ?? 0) + 1);

      if (depth < MAX_NESTED_DEPTH && isPlainDocument(value)) {
        walk(value, path, depth + 1);
      }
    }
  }

  for (const doc of docs) walk(doc, "", 1);

  const total = docs.length;
  const columns: ColumnInfo[] = [];
  for (const [name, acc] of fields) {
    let udtName = "text";
    let best = 0;
    for (const [udt, count] of acc.udtCounts) {
      if (count > best) {
        best = count;
        udtName = udt;
      }
    }
    if (acc.udtCounts.size === 0) udtName = "text";

    columns.push({
      name,
      dataType: udtName,
      udtName,
      nullable: name === "_id" ? false : acc.seen < total,
      default: null,
      isGenerated: name === "_id",
      ordinal: acc.firstOrdinal,
      comment: null,
      enumValues: null,
      enumSchema: null,
      arrayElementEnumSchema: null,
      maxLength: null,
      numeric: null,
    });
  }

  columns.sort((a, b) => {
    if (a.name === "_id") return -1;
    if (b.name === "_id") return 1;
    return a.ordinal - b.ordinal;
  });
  columns.forEach((c, i) => (c.ordinal = i + 1));

  if (!columns.some((c) => c.name === "_id")) {
    columns.unshift({
      name: "_id",
      dataType: "objectid",
      udtName: "objectid",
      nullable: false,
      default: null,
      isGenerated: true,
      ordinal: 0,
      comment: null,
      enumValues: null,
      enumSchema: null,
      arrayElementEnumSchema: null,
      maxLength: null,
      numeric: null,
    });
    columns.forEach((c, i) => (c.ordinal = i + 1));
  }

  const nestedNames = new Set([...fields].filter(([, acc]) => acc.firstDepth > 1).map(([name]) => name));
  return columns.filter((c) => !nestedNames.has(c.name));
}

function inferUdt(value: unknown): string {
  if (value instanceof ObjectId) return "objectid";
  if (value instanceof Date) return "timestamp";
  if (value instanceof Decimal128) return "numeric";
  if (value instanceof Long) return "int8";
  if (typeof value === "boolean") return "bool";
  if (typeof value === "number") return Number.isInteger(value) ? "int8" : "float8";
  if (typeof value === "string") return "text";
  if (Array.isArray(value) || (typeof value === "object" && value !== null)) return "jsonb";
  return "text";
}
