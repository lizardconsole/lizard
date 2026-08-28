import type { ConnectionCatalog, ConnectionConfig, ColumnInfo, IndexInfo, TableInfo } from "@/lib/types";
import { ROW_ESTIMATE_UNKNOWN } from "@/lib/row-estimate";
import { leadingIndexColumns } from "@/lib/introspect/heuristics";
import { ObjectId, Decimal128, Long, type Document } from "mongodb";
import { getMongoDb, READ_MAX_TIME_MS } from "./client";
import { mapWithConcurrency } from "@/lib/concurrency";
import { MONGO_COLLECTION_INTROSPECT_CONCURRENCY } from "@/config";

// How many documents to sample per collection when inferring its shape. Enough
// to catch optional fields without scanning a large collection.
const SAMPLE_SIZE = 100;

export async function introspectMongo(conn: ConnectionConfig): Promise<ConnectionCatalog> {
  const db = await getMongoDb(conn, "read");
  const dbName = conn.database;

  const collections = await db.listCollections({}, { nameOnly: false }).toArray();
  // Skip system collections (indexes, views metadata, …).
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
    // Always the one synthetic schema, even with zero tables — an empty
    // database is a real, valid state (lib/introspect/catalog.ts's
    // listSchemaNames always reports this schema exists for a Mongo
    // connection), not the absence of one. Omitting it here left
    // app/api/catalog/[connection]/route.ts unable to find a schema the
    // sidebar already believed in, 404ing instead of showing "No tables."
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
    primaryKey: ["_id"], // every MongoDB document is keyed by _id
    foreignKeys: [], // no declared relationships in a document store
    uniqueConstraints: [],
    checkConstraints: [],
    indexedColumns: leadingIndexColumns(indexes),
    indexes,
  };
}

type MongoCollection = ReturnType<Awaited<ReturnType<typeof getMongoDb>>["collection"]>;

// `$sample` needs a real collection; views don't support it, so fall back to a
// plain limited find there.
async function sampleDocuments(coll: MongoCollection, kind: "table" | "view"): Promise<Document[]> {
  try {
    return kind === "view"
      ? await coll.find({}, { limit: SAMPLE_SIZE, maxTimeMS: READ_MAX_TIME_MS }).toArray()
      : await coll.aggregate([{ $sample: { size: SAMPLE_SIZE } }], { maxTimeMS: READ_MAX_TIME_MS }).toArray();
  } catch {
    return coll.find({}, { limit: SAMPLE_SIZE, maxTimeMS: READ_MAX_TIME_MS }).toArray();
  }
}

// Cheap metadata count, not an exact scan.
async function estimateRowCount(coll: MongoCollection, kind: "table" | "view"): Promise<number> {
  if (kind === "view") return 0;
  try {
    return await coll.estimatedDocumentCount({ maxTimeMS: READ_MAX_TIME_MS });
  } catch {
    return ROW_ESTIMATE_UNKNOWN; // unknown, not empty — see lib/row-estimate.ts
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
        columns: keys.map((k) => k.split(".")[0]),
        unique: idx.unique === true,
        primary: idx.name === "_id_",
        // A non-1/-1 key value is the index type (text, 2dsphere, hashed, …).
        method: typeof idx.key?.[keys[0]] === "string" ? String(idx.key[keys[0]]) : "btree",
        partial: idx.partialFilterExpression !== undefined,
      }));
  } catch {
    // _id is always indexed even if listing fails
    return [{ name: "_id_", columns: ["_id"], unique: true, primary: true, method: "btree", partial: false }];
  }
}

interface FieldAcc {
  udtCounts: Map<string, number>;
  seen: number; // docs in which this field was present and non-null
  firstOrdinal: number;
  // 1 for a top-level field, >1 for a leaf reached via walk()'s recursion.
  // whether the name happens to contain a "." — a top-level field that is
  // itself literally named with a dot (legal, if unusual, in modern Mongo)
  // must still land in `columns` exactly like before nested-field support
  // existed, not get miscategorized as a synthesized nested leaf.
  firstDepth: number;
}

// A nested sub-document worth recursing into — a plain embedded object, not
// an array (see MAX_NESTED_DEPTH's comment below for why arrays are excluded)
// and not one of the BSON wrapper types that also happen to be `typeof
// "object"` but have no meaningful sub-fields of their own (ObjectId,
// Decimal128, Long/Timestamp, Binary/UUID, Code, DBRef, BSONRegExp,
// BSONSymbol, MinKey/MaxKey, Double, Int32, …). Rather than enumerate every
// wrapper class individually (and silently miss the next one a future bson
// version adds), this checks `_bsontype` — the bson library's own
// established duck-typing marker every one of those classes sets, used
// internally for exactly this kind of type discrimination. Date is the one
// exception worth excluding explicitly: it's a native JS class with no
// `_bsontype` of its own.
function isPlainDocument(value: unknown): value is Document {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    !("_bsontype" in value)
  );
}

// Caps a dotted path like "user.name.first" at 4 segments. A safety bound
// against a pathologically deep document in the sample, not a modeled limit —
// real documents rarely nest this deep.
const MAX_NESTED_DEPTH = 4;

// A safety bound on how many synthesized nested-leaf columns one table can
// report, independent of depth — a document that's merely *wide* at a nested
// level (many sibling keys, not many levels deep) isn't caught by
// MAX_NESTED_DEPTH at all.
function inferColumns(docs: Document[]): ColumnInfo[] {
  const fields = new Map<string, FieldAcc>();
  let ordinalCounter = 0;

  function walk(doc: Document, prefix: string, depth: number): void {
    for (const [key, value] of Object.entries(doc)) {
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

      // Recursing immediately (rather than after the sibling loop finishes)
      // means a field's own dotted children land right after it in ordinal
      // order — columns.sort below keeps that grouping, so a picker built
      // off this list naturally clusters "user", "user.id", "user.name.*"
      // together with no extra sorting logic of its own.
      if (depth < MAX_NESTED_DEPTH && isPlainDocument(value)) {
        walk(value, path, depth + 1);
      }
    }
  }

  for (const doc of docs) walk(doc, "", 1);

  const total = docs.length;
  const columns: ColumnInfo[] = [];
  for (const [name, acc] of fields) {
    // Pick the dominant inferred type; ties fall back to "text".
    let udtName = "text";
    let best = 0;
    for (const [udt, count] of acc.udtCounts) {
      if (count > best) {
        best = count;
        udtName = udt;
      }
    }
    // A field with only null/missing values across the sample.
    if (acc.udtCounts.size === 0) udtName = "text";

    columns.push({
      name,
      dataType: udtName,
      udtName,
      // _id is always present and required; other fields are nullable if the
      // sample ever lacked them.
      nullable: name === "_id" ? false : acc.seen < total,
      default: null,
      // _id is auto-assigned by the server when omitted — treat like a
      // generated column so the create form doesn't require it.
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

  // Ensure _id sorts first; keep sampled order otherwise.
  columns.sort((a, b) => {
    if (a.name === "_id") return -1;
    if (b.name === "_id") return 1;
    return a.ordinal - b.ordinal;
  });
  columns.forEach((c, i) => (c.ordinal = i + 1));

  // A collection with zero sampled docs still needs an editable _id column.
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

// Map a sampled BSON value to a Postgres-style udtName so the shared widget and
// display-column heuristics apply without a Mongo branch.
function inferUdt(value: unknown): string {
  if (value instanceof ObjectId) return "objectid";
  if (value instanceof Date) return "timestamp";
  if (value instanceof Decimal128) return "numeric";
  if (value instanceof Long) return "int8";
  if (typeof value === "boolean") return "bool";
  if (typeof value === "number") return Number.isInteger(value) ? "int8" : "float8";
  if (typeof value === "string") return "text";
  // Arrays and embedded documents both render as JSON.
  if (Array.isArray(value) || (typeof value === "object" && value !== null)) return "jsonb";
  return "text";
}
