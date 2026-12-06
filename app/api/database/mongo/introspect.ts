import type { ConnectionCatalog, ConnectionConfig, ColumnInfo, IndexInfo, TableInfo } from "@/lib/types";
import { ROW_ESTIMATE_UNKNOWN } from "@/lib/row-estimate";
import { leadingIndexColumns } from "@/lib/introspect/heuristics";
import { ObjectId, Decimal128, Long, type Document } from "mongodb";
import { objectIdLike } from "@/lib/mongo";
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

  const [docs, rowEstimate, sizeBytes, indexes] = await Promise.all([
    sampleDocuments(coll),
    estimateRowCount(coll, kind),
    collectionSize(coll, kind),
    listIndexes(coll, kind),
  ]);

  const dynamicKeys = detectDynamicRootKeys(docs);
  const columns = inferColumns(docs, dynamicKeys);

  return {
    schema,
    name,
    kind,
    comment: dynamicKeys ? `top-level ${dynamicKeysNote(dynamicKeys)}, not listed as columns` : null,
    rowEstimate,
    sizeBytes,
    columns,
    primaryKey: ["_id"],
    foreignKeys: [],
    uniqueConstraints: [],
    checkConstraints: [],
    indexedColumns: leadingIndexColumns(indexes),
    indexes,
  };
}

export type MongoCollection = ReturnType<Awaited<ReturnType<typeof getMongoDb>>["collection"]>;

export async function sampleDocuments(coll: MongoCollection): Promise<Document[]> {
  try {
    return await coll.aggregate([{ $sample: { size: SAMPLE_SIZE } }], { maxTimeMS: READ_MAX_TIME_MS }).toArray();
  } catch {
    return coll.find({}, { limit: SAMPLE_SIZE, maxTimeMS: READ_MAX_TIME_MS }).toArray();
  }
}

async function estimateRowCount(coll: MongoCollection, kind: "table" | "view"): Promise<number> {
  if (kind === "view") return ROW_ESTIMATE_UNKNOWN;
  try {
    return await coll.estimatedDocumentCount({ maxTimeMS: READ_MAX_TIME_MS });
  } catch {
    return ROW_ESTIMATE_UNKNOWN;
  }
}

async function collectionSize(coll: MongoCollection, kind: "table" | "view"): Promise<number | undefined> {
  if (kind === "view") return undefined;
  try {
    const shards = await coll.aggregate([{ $collStats: { storageStats: {} } }], { maxTimeMS: READ_MAX_TIME_MS }).toArray();
    const storages = shards.map((s) => s.storageStats).filter(Boolean);
    if (storages.length === 0) return undefined;
    return storages.reduce((sum, s) => sum + Number(s.storageSize ?? 0) + Number(s.totalIndexSize ?? 0), 0);
  } catch {
    return undefined;
  }
}

async function listIndexes(coll: MongoCollection, kind: "table" | "view"): Promise<IndexInfo[]> {
  if (kind === "view") return [];
  try {
    const raw = await coll.indexes();
    return raw
      .map((idx) => ({ idx, keys: Object.keys(idx.key ?? {}) }))
      .filter(({ keys }) => keys.length > 0)
      .map(({ idx, keys }) => ({
        name: idx.name ?? keys.join("_"),
        columns: [...new Set(keys.map((k) => k.split(".")[0] ?? k))],
        unique: idx.unique === true,
        primary: idx.name === "_id_",
        method: typeof idx.key?.[keys[0] ?? ""] === "string" ? String(idx.key[keys[0] ?? ""]) : "btree",
        partial: idx.partialFilterExpression !== undefined,
        ttlSeconds: typeof idx.expireAfterSeconds === "number" ? idx.expireAfterSeconds : undefined,
      }));
  } catch {
    return [{ name: "_id_", columns: ["_id"], unique: true, primary: true, method: "btree", partial: false }];
  }
}

interface FieldAcc {
  udtCounts: Map<string, number>;
  firstOrdinal: number;
}

export const DYNAMIC_KEY = "<key>";

const MIN_OCCURRENCES = 10;
const MIN_DYNAMIC_KEYS = 5;
const FIXED_KEY_SHARE = 0.5;
const MIN_KEY_RATIO = 5;
const ID_KEY_RATIO = 3;
const ID_KEY_SHARE = 0.8;
const EXAMPLE_KEYS = 3;

export interface DynamicKeys {
  fixed: Set<string>;
  distinct: number;
  occurrences: number;
  examples: string[];
  idLike: boolean;
}

export function detectDynamicKeys(objects: Document[]): DynamicKeys | undefined {
  const occurrences = objects.length;
  if (occurrences === 0) return undefined;

  const keyLists = objects.map((object) => Object.keys(object));
  const counts = new Map<string, number>();
  for (const keys of keyLists) {
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const enoughSamples = occurrences >= MIN_OCCURRENCES;
  const fixed = new Set(
    [...counts]
      .filter(([key, count]) => key === "_id" || (enoughSamples && count / occurrences >= FIXED_KEY_SHARE && !objectIdLike(key)))
      .map(([key]) => key),
  );
  const dynamic = [...counts.keys()].filter((key) => !fixed.has(key));
  if (dynamic.length < MIN_DYNAMIC_KEYS) return undefined;

  const idKeys = dynamic.filter(objectIdLike);
  const idLike = idKeys.length / dynamic.length >= ID_KEY_SHARE;
  const mapKeys = idLike ? idKeys : dynamic;
  if (idLike) for (const key of dynamic) if (!objectIdLike(key)) fixed.add(key);

  const found = { fixed, distinct: mapKeys.length, occurrences, examples: mapKeys.slice(0, EXAMPLE_KEYS), idLike };
  const perObject = keyLists.map((keys) => keys.filter((key) => !fixed.has(key)).length).filter((n) => n > 0);
  if (idLike && perObject.some((n) => n > MONGO_MAX_DISTINCT_CHILD_KEYS)) return found;
  if (perObject.length < MIN_OCCURRENCES) return undefined;

  const keysPerObject = perObject.reduce((sum, n) => sum + n, 0) / perObject.length;
  const threshold = idLike ? ID_KEY_RATIO : Math.max(MIN_KEY_RATIO, perObject.length / 4);
  return mapKeys.length / keysPerObject >= threshold ? found : undefined;
}

export function dynamicKeysNote({ distinct, occurrences, examples }: DynamicKeys): string {
  return `dynamic keys (${distinct} distinct in ${occurrences} sampled), e.g. ${examples.map((key) => JSON.stringify(key)).join(", ")}`;
}

export function detectDynamicRootKeys(docs: Document[]): DynamicKeys | undefined {
  const found = detectDynamicKeys(docs);
  return found?.idLike ? found : undefined;
}

export function inferColumns(docs: Document[], dynamicKeys = detectDynamicRootKeys(docs)): ColumnInfo[] {
  const fields = new Map<string, FieldAcc>();

  for (const doc of docs) {
    for (const [key, value] of Object.entries(doc)) {
      if (dynamicKeys && !dynamicKeys.fixed.has(key)) continue;
      let acc = fields.get(key);
      if (!acc) {
        acc = { udtCounts: new Map(), firstOrdinal: fields.size };
        fields.set(key, acc);
      }
      if (value === null || value === undefined) continue;
      const udt = inferUdt(value);
      acc.udtCounts.set(udt, (acc.udtCounts.get(udt) ?? 0) + 1);
    }
  }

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
      nullable: name !== "_id",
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

  return columns;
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
