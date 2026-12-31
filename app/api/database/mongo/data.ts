import type { RowCountResponse } from "@/lib/types/route";
import { BSON, type Abortable, type Collection, type Document, type Filter, type FindOptions } from "mongodb";
import { format } from "date-fns";
import { TZDate } from "@date-fns/tz";
import { isSmallTable, isRowEstimateKnown } from "@/lib/row-estimate";
import { EXACT_COUNT_ROW_LIMIT } from "@/config/database";
import type { ConnectionConfig, ColumnOverride, FkLabels, SchemaTable } from "@/lib/types";
import type { BrowseOptions, ListParams, GroupedListParams, ExportSpec, WriteOptions, RowShape } from "@/app/api/data/types";
import { fetchFkLabels } from "@/app/api/data/fk-labels";
import type { FilterCondition, Combinator } from "@/lib/data/filters";
import { fkLabelFor } from "@/lib/data/fk-labels";
import { createRowWriter } from "@/lib/exports/writers";
import { EXPORT_BATCH_SIZE, IMPORT_BATCH_SIZE, PAGE_MAX_SIZE } from "@/config";
import { ImportTally, batchImportRecords, type ImportRecord, type ImportResult, type ImportRow } from "@/lib/imports/result";
import { effectiveKey, findColumn, findUpdatedAtColumn, guessDisplayColumn, hasColumn } from "@/lib/introspect/heuristics";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { getColumnOverrides, listTableOverridesForConnection } from "@/lib/metadata/store";
import { logAudit } from "@/lib/metadata/audit";
import { history } from "@/lib/metadata";
import { tableBus } from "@/lib/table-bus";
import { getMongoDb, READ_MAX_TIME_MS, WRITE_MAX_TIME_MS } from "./client";
import { serializeDoc, serializeValue, coerceWriteValue } from "@/lib/mongo";
import { buildMongoFilter, andFilters, coerceValue } from "./filters";
import { escapeRegex } from "@/lib/database/query";
import { buildMongoSearchFilter } from "./search";
import { requestTimezone } from "@/lib/timezone";
import { getPath } from "@/lib/utils";
import { CrudError } from "@/lib/errors";

interface ListFindOptions extends FindOptions, Abortable {}

interface IdDocument {
  _id: unknown;
}

interface WriteError {
  index: number;
  errmsg?: string;
}

function flattenPromotedColumns(doc: Document, overrides: ColumnOverride[]): void {
  for (const o of overrides) {
    if (o.extra.virtual) (doc as Record<string, unknown>)[o.column] = getPath(doc, o.column);
  }
}

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new CrudError("Request cancelled before the write started", 499);
}

function pkFromRow(table: SchemaTable, row: Record<string, unknown>): Record<string, unknown> {
  const pk: Record<string, unknown> = {};
  for (const col of effectiveKey(table)) pk[col] = row[col];
  return pk;
}

function dayKeyInZone(d: Date, timezone: string): string {
  return `${format(new TZDate(d, timezone), "yyyy-MM-dd")} 00:00:00`;
}

function assertColumn(table: SchemaTable, column: string): void {
  if (!hasColumn(table, column)) {
    throw new CrudError(`Unknown column: ${column}`);
  }
}

export async function mongoDisplayColumn(conn: ConnectionConfig, table: SchemaTable): Promise<string | null> {
  const override = resolveTableOverride(await listTableOverridesForConnection(conn.id), conn.id, table.schema, table.name);
  if (override?.displayColumn && table.columns.some((c) => c.name === override.displayColumn)) {
    return override.displayColumn;
  }
  return guessDisplayColumn(table);
}

function rowProjection(overrides: ColumnOverride[], shape: RowShape, keep: (string | null)[]): Record<string, 0 | 1> | undefined {
  const prunable = overrides.filter((o) => o.hidden || (shape === "rows" && o.hiddenInGrid)).map((o) => o.column);
  if (prunable.length === 0) return undefined;
  const keepSet = new Set(keep.filter((c): c is string => !!c));
  const projection: Record<string, 0 | 1> = {};
  for (const col of prunable) {
    if (!keepSet.has(col)) projection[col] = 0;
  }
  return Object.keys(projection).length > 0 ? projection : undefined;
}

function sortSpec(table: SchemaTable, sort?: string, sortDir?: "asc" | "desc"): Record<string, 1 | -1> {
  if (sort && hasColumn(table, sort)) {
    return { [sort]: sortDir === "desc" ? -1 : 1 };
  }
  return { _id: -1 };
}

async function whereFor(conn: ConnectionConfig, table: SchemaTable, filters?: FilterCondition[], combinator?: Combinator, search?: string) {
  const filter = buildMongoFilter(table, filters ?? [], combinator ?? "and");
  const searchFilter = search ? await buildMongoSearchFilter(conn, table, search) : null;
  return andFilters(filter, searchFilter);
}

export async function mongoListRows(conn: ConnectionConfig, table: SchemaTable, params: ListParams, { signal, actor }: BrowseOptions) {
  const timezone = await requestTimezone();
  const overrides = await getColumnOverrides(conn.id, table.schema, table.name);
  const db = await getMongoDb(conn, "read");
  const coll = db.collection(table.name);
  const where = await whereFor(conn, table, params.filters, params.combinator, params.search);
  const pageSize = Math.min(Math.max(params.pageSize, 1), PAGE_MAX_SIZE);
  const skip = Math.max(params.page, 0) * pageSize;
  const documents = params.shape === "documents";
  const projection = rowProjection(overrides, params.shape ?? "rows", [
    ...effectiveKey(table),
    await mongoDisplayColumn(conn, table),
    params.sort ?? null,
  ]);

  const findOptions: ListFindOptions = { maxTimeMS: READ_MAX_TIME_MS, signal };
  if (projection) findOptions.projection = projection;
  if (documents) {
    findOptions.promoteValues = false;
    findOptions.promoteLongs = false;
  }

  const sort = sortSpec(table, params.sort, params.sortDir);
  const docs = await coll
    .find(where, findOptions)
    .sort(sort)
    .skip(skip)
    .limit(pageSize + 1)
    .toArray();

  const hasMore = docs.length > pageSize;
  const pageDocs = hasMore ? docs.slice(0, pageSize) : docs;
  const total = await listTotal(coll, table, where, signal);
  const query = `db.${table.name}.find(${BSON.EJSON.stringify(where)}).sort(${JSON.stringify(sort)}).skip(${skip}).limit(${pageSize})`;
  logAudit.browse({ actor, connectionId: conn.id, sql: query, rowCount: pageDocs.length });
  if (documents) {
    const rows = pageDocs.map((d) => BSON.EJSON.serialize(d, { relaxed: false }));
    return { rows, hasMore, total, fkLabels: {} };
  }
  for (const d of pageDocs) flattenPromotedColumns(d, overrides);
  const rows = pageDocs.map((d) => serializeDoc(d, timezone));
  const fkLabels = await fetchFkLabels(conn, table, rows, { signal });
  return { rows, hasMore, total, fkLabels };
}

async function listTotal(coll: Collection, table: SchemaTable, where: Filter<Document>, signal: AbortSignal): Promise<number | null> {
  if (isSmallTable(table.rowEstimate, EXACT_COUNT_ROW_LIMIT)) {
    return coll.countDocuments(where, { maxTimeMS: READ_MAX_TIME_MS, signal });
  }
  if (Object.keys(where).length === 0 && isRowEstimateKnown(table.rowEstimate)) return table.rowEstimate;
  return null;
}

interface DayGroup {
  _id: Date;
  count: number;
}

export async function mongoListGroupedRows(
  conn: ConnectionConfig,
  table: SchemaTable,
  params: GroupedListParams,
  { signal, actor }: BrowseOptions,
) {
  assertColumn(table, params.groupBy);
  const timezone = await requestTimezone();
  const overrides = await getColumnOverrides(conn.id, table.schema, table.name);
  const db = await getMongoDb(conn, "read");
  const coll = db.collection(table.name);
  const where = await whereFor(conn, table, params.filters, params.combinator, params.search);
  const perGroup = Math.min(Math.max(params.perGroup, 1), PAGE_MAX_SIZE);
  const maxGroups = Math.min(Math.max(params.maxGroups ?? 50, 1), 200);
  const sort = sortSpec(table, params.sort, params.sortDir);
  const logGroups = (pipeline: Document[], rowCount: number) =>
    logAudit.browse({ actor, connectionId: conn.id, sql: `db.${table.name}.aggregate(${BSON.EJSON.stringify(pipeline)})`, rowCount });

  if (params.groupKind === "day") {
    const dayMatch = params.dateRange
      ? andFilters(
          where,
          buildMongoFilter(
            table,
            [
              { column: params.dateRange.column, op: "gte", value: params.dateRange.gte },
              { column: params.dateRange.column, op: "lt", value: params.dateRange.lt },
            ],
            "and",
          ),
        )
      : where;
    const dayPipeline: Document[] = [
      { $match: dayMatch },
      {
        $group: {
          _id: { $dateTrunc: { date: `$${params.groupBy}`, unit: "day", timezone } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
      { $limit: maxGroups },
    ];
    const grouped = await coll.aggregate(dayPipeline, { maxTimeMS: READ_MAX_TIME_MS, allowDiskUse: true, signal }).toArray();
    const days = grouped.filter((g) => g._id instanceof Date) as DayGroup[];
    const groupCounts: Record<string, number> = {};
    for (const g of days) groupCounts[dayKeyInZone(g._id, timezone)] = g.count;

    const perDay = await Promise.all(
      days.map(async (g) => {
        const start = g._id;
        const end = new Date(start.getTime() + 86_400_000);
        const dayFilter = andFilters(where, { [params.groupBy]: { $gte: start, $lt: end } });
        const docs = await coll.find(dayFilter, { maxTimeMS: READ_MAX_TIME_MS, signal }).sort(sort).limit(perGroup).toArray();
        for (const d of docs) flattenPromotedColumns(d, overrides);
        return docs.map((d) => serializeDoc(d, timezone));
      }),
    );
    const dayRows = perDay.flat();
    logGroups(dayPipeline, dayRows.length);
    return { rows: dayRows, groupCounts, fkLabels: {} as FkLabels };
  }

  const pipeline: Document[] = [
    { $match: where },
    { $sort: sort },
    { $group: { _id: `$${params.groupBy}`, docs: { $push: "$$ROOT" }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
    { $limit: maxGroups },
    { $project: { docs: { $slice: ["$docs", perGroup] }, count: 1 } },
  ];
  const rows = await coll.aggregate(pipeline, { maxTimeMS: READ_MAX_TIME_MS, allowDiskUse: true, signal }).toArray();

  const outRows: Record<string, unknown>[] = [];
  const groupCounts: Record<string, number> = {};
  for (const g of rows) {
    const keyVal = g._id;
    const key = keyVal == null ? "" : keyVal instanceof Date ? String(serializeValue(keyVal, timezone)) : String(keyVal);
    groupCounts[key] = g.count as number;
    for (const doc of g.docs as Record<string, unknown>[]) {
      flattenPromotedColumns(doc, overrides);
      outRows.push(serializeDoc(doc, timezone));
    }
  }

  const fkLabels = await fetchFkLabels(conn, table, outRows, { signal });
  logGroups(pipeline, outRows.length);
  return { rows: outRows, groupCounts, fkLabels };
}

export async function runMongoExport(
  conn: ConnectionConfig,
  table: SchemaTable,
  spec: ExportSpec,
  sink: NodeJS.WritableStream,
  signal: AbortSignal,
  onProgress?: (rowsWritten: number) => void,
): Promise<RowCountResponse> {
  const timezone = await requestTimezone();
  const overrides = await getColumnOverrides(conn.id, table.schema, table.name);
  const db = await getMongoDb(conn, "read");
  const coll = db.collection(table.name);
  const where = await whereFor(conn, table, spec.filters, spec.combinator, spec.search);
  const baseSort = sortSpec(table, spec.sort, spec.sortDir);
  const sort: Record<string, 1 | -1> = "_id" in baseSort ? baseSort : { ...baseSort, _id: 1 };

  const validNames = new Set(table.columns.map((c) => c.name));
  const requested = spec.columns.filter((c) => validNames.has(c));
  const baseColumns = requested.length > 0 ? requested : table.columns.map((c) => c.name);
  const outputColumns = baseColumns.flatMap((c) => (spec.labelColumns.includes(c) ? [c, `${c} (label)`] : [c]));
  const rowLimit = spec.rowLimit ?? Infinity;
  const writer = createRowWriter(spec.format, sink, outputColumns, { signal });

  let rowCount = 0;
  for (let offset = 0; ; offset += EXPORT_BATCH_SIZE) {
    if (signal.aborted) throw new Error("Query cancelled");
    const remaining = rowLimit - rowCount;
    if (remaining <= 0) break;
    const pageSize = Math.min(EXPORT_BATCH_SIZE, remaining);
    const docs = await coll
      .find(where, { maxTimeMS: READ_MAX_TIME_MS, signal })
      .sort(sort)
      .skip(offset)
      .limit(pageSize + 1)
      .toArray();
    const hasMore = docs.length > pageSize;
    const pageDocs = hasMore ? docs.slice(0, pageSize) : docs;
    if (pageDocs.length === 0) break;
    for (const d of pageDocs) flattenPromotedColumns(d, overrides);
    const pageRows = pageDocs.map((d) => serializeDoc(d, timezone));

    let outputRows = pageRows;
    if (spec.labelColumns.length > 0) {
      const fkLabels = await fetchFkLabels(conn, table, pageRows, { signal });
      outputRows = pageRows.map((row) => {
        const withLabels: Record<string, unknown> = { ...row };
        for (const col of spec.labelColumns) {
          withLabels[`${col} (label)`] = fkLabelFor(fkLabels, col, row) ?? null;
        }
        return withLabels;
      });
    }
    const narrowedRows = outputRows.map((row) => {
      const out: Record<string, unknown> = {};
      for (const c of outputColumns) out[c] = row[c] ?? null;
      return out;
    });
    await writer.rows(narrowedRows);
    rowCount += pageRows.length;
    onProgress?.(rowCount);
    if (!hasMore) break;
  }
  await writer.close();
  return { rowCount };
}

function keyFilter(table: SchemaTable, key: Record<string, unknown>): Record<string, unknown> {
  const cols = Object.keys(key);
  if (cols.length === 0) throw new CrudError("No lookup key provided");
  const filter: Record<string, unknown> = {};
  for (const col of cols) {
    assertColumn(table, col);
    filter[col] = coerceValue(table, col, key[col]);
  }
  return filter;
}

export async function mongoGetRow(conn: ConnectionConfig, table: SchemaTable, key: Record<string, unknown>, signal: AbortSignal) {
  const db = await getMongoDb(conn, "read");
  const coll = db.collection(table.name);
  const doc = await coll.findOne(keyFilter(table, key), { maxTimeMS: READ_MAX_TIME_MS, signal });
  if (!doc) throw new CrudError("Row not found", 404);
  flattenPromotedColumns(doc, await getColumnOverrides(conn.id, table.schema, table.name));
  const row = serializeDoc(doc, await requestTimezone());
  const fkLabels = await fetchFkLabels(conn, table, [row], { signal });
  return { row, fkLabels };
}

export async function mongoColumnSuggestions(
  conn: ConnectionConfig,
  table: SchemaTable,
  column: string,
  search: string,
  mode: "contains" | "prefix" = "contains",
  limit = 20,
): Promise<string[]> {
  assertColumn(table, column);
  const db = await getMongoDb(conn, "read");
  const coll = db.collection(table.name);
  const match: Record<string, unknown> = { [column]: { $ne: null } };
  if (search) {
    const esc = escapeRegex(search);
    match[column] = { $ne: null, $regex: mode === "prefix" ? `^${esc}` : esc, $options: "i" };
  }
  const groups = await coll
    .aggregate<IdDocument>(
      [{ $match: match }, { $unwind: `$${column}` }, { $group: { _id: `$${column}` } }, { $sort: { _id: 1 } }, { $limit: limit }],
      { maxTimeMS: READ_MAX_TIME_MS, allowDiskUse: true },
    )
    .toArray();
  return groups
    .map((g) => g._id)
    .filter((v) => typeof v === "string" || typeof v === "number")
    .map((v) => String(v));
}

export async function mongoDistinctColumnValues(
  conn: ConnectionConfig,
  table: SchemaTable,
  column: string,
  search: string,
): Promise<string[]> {
  assertColumn(table, column);
  const db = await getMongoDb(conn, "read");
  const coll = db.collection(table.name);
  const sampled = await coll
    .aggregate<IdDocument>(
      [{ $match: { [column]: { $ne: null } } }, { $limit: 500 }, { $unwind: `$${column}` }, { $group: { _id: `$${column}` } }],
      { maxTimeMS: READ_MAX_TIME_MS, allowDiskUse: true },
    )
    .toArray();
  const values = sampled.map((g) => g._id);
  const q = search.toLowerCase();
  const flat = new Set<string>();
  for (const v of values) {
    if (typeof v === "string" && v) flat.add(v);
    else if (typeof v === "number") flat.add(String(v));
  }
  return [...flat]
    .filter((v) => !q || v.toLowerCase().includes(q))
    .sort()
    .slice(0, 50);
}

function coercePayload(table: SchemaTable, data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    out[k] = coerceWriteValue(v, findColumn(table, k)?.udtName);
  }
  return out;
}

function nestDottedKeys(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (!k.includes(".")) {
      out[k] = v;
      continue;
    }
    const segs = k.split(".");
    let cur = out;
    for (const seg of segs.slice(0, -1)) {
      if (typeof cur[seg] !== "object" || cur[seg] === null || Array.isArray(cur[seg])) cur[seg] = {};
      cur = cur[seg] as Record<string, unknown>;
    }
    const leaf = segs.at(-1);
    if (leaf) cur[leaf] = v;
  }
  return out;
}

export async function mongoCreateRow(
  conn: ConnectionConfig,
  table: SchemaTable,
  data: Record<string, unknown>,
  { signal, actor }: WriteOptions,
) {
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  const doc = nestDottedKeys(coercePayload(table, data));
  if (doc._id == null || doc._id === "") delete doc._id;
  if (Object.keys(doc).length === 0) throw new CrudError("No writable columns in payload");
  assertNotAborted(signal);
  const db = await getMongoDb(conn, "write");
  const coll = db.collection(table.name);
  try {
    const res = await coll.insertOne(doc, { maxTimeMS: WRITE_MAX_TIME_MS });
    logAudit({
      ...(actor !== undefined && { actor }),
      action: "create",
      sql: `insertOne ${conn.database}.${table.name}`,
      connections: [conn.id],
      rowCount: 1,
    });
    const inserted = await coll.findOne({ _id: res.insertedId }, { maxTimeMS: READ_MAX_TIME_MS, signal });
    const timezone = await requestTimezone();
    const overrides = await getColumnOverrides(conn.id, table.schema, table.name);
    const result = inserted ?? { ...doc, _id: res.insertedId };
    flattenPromotedColumns(result, overrides);
    const serialized = serializeDoc(result, timezone);
    await history.save({
      connectionId: conn.id,
      schema: table.schema,
      table: table.name,
      pk: pkFromRow(table, serialized),
      action: "create",
      data: serialized,
      actor,
    });
    tableBus.publishRow(
      { connectionId: conn.id, schema: table.schema, table: table.name },
      {
        type: "row",
        action: "create",
        pk: pkFromRow(table, serialized),
        ...(actor !== undefined && { actor }),
      },
    );
    return serialized;
  } catch (e) {
    throw friendlyError(e);
  }
}

interface MongoWriteError {
  insertedCount?: number;
  writeErrors?: WriteError[];
}

export async function mongoImportRows(
  conn: ConnectionConfig,
  table: SchemaTable,
  records: AsyncIterable<ImportRecord>,
  targetColumns: string[],
  { signal, actor }: WriteOptions,
): Promise<ImportResult> {
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  assertNotAborted(signal);
  const db = await getMongoDb(conn, "write");
  const coll = db.collection(table.name);
  const tally = new ImportTally();

  async function flush(batch: ImportRow[]): Promise<void> {
    const docs = batch.map((r) => {
      const d = nestDottedKeys(coercePayload(table, r.data));
      if (d._id == null || d._id === "") delete d._id;
      return d;
    });
    try {
      const res = await coll.insertMany(docs, { ordered: false, maxTimeMS: WRITE_MAX_TIME_MS });
      tally.inserted += res.insertedCount;
    } catch (e: unknown) {
      const err = e as MongoWriteError;
      if (!err.writeErrors) throw friendlyError(e);
      tally.inserted += err.insertedCount ?? 0;
      for (const we of err.writeErrors) tally.addError(batch[we.index]?.index ?? we.index, we.errmsg ?? "insert failed");
    }
  }

  try {
    await batchImportRecords(records, targetColumns, IMPORT_BATCH_SIZE, tally, flush, { signal });
    return tally.result();
  } finally {
    if (tally.inserted > 0) {
      logAudit({
        ...(actor !== undefined && { actor }),
        action: "import",
        sql: `insertMany ${conn.database}.${table.name} (${tally.inserted} rows)`,
        connections: [conn.id],
        rowCount: tally.inserted,
      });
      tableBus.publishRow({ connectionId: conn.id, schema: table.schema, table: table.name }, { type: "row", action: "bulk", pk: null });
    }
  }
}

export async function mongoUpdateRow(
  conn: ConnectionConfig,
  table: SchemaTable,
  pk: Record<string, unknown>,
  data: Record<string, unknown>,
  expectedUpdatedAt: string | undefined,
  { signal, actor }: WriteOptions,
) {
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  const keyOnly = keyFilter(table, pk);
  const payload = coercePayload(table, data);
  delete payload._id;
  if (Object.keys(payload).length === 0) throw new CrudError("No writable columns in payload");
  assertNotAborted(signal);
  const updatedAtCol = findUpdatedAtColumn(table.columns);
  const expected = expectedUpdatedAt && updatedAtCol ? new Date(expectedUpdatedAt) : null;
  const filter = expected && !isNaN(expected.getTime()) ? { ...keyOnly, [updatedAtCol!]: expected } : keyOnly;
  const db = await getMongoDb(conn, "write");
  const coll = db.collection(table.name);
  try {
    const overrides = await getColumnOverrides(conn.id, table.schema, table.name);
    const timezone = await requestTimezone();
    const before = await history.before(() => coll.findOne(keyOnly, { maxTimeMS: READ_MAX_TIME_MS, signal }), signal);
    if (before) flattenPromotedColumns(before, overrides);
    const beforeSerialized = before ? serializeDoc(before, timezone) : null;
    const res = await coll.updateOne(filter, { $set: payload }, { maxTimeMS: WRITE_MAX_TIME_MS });
    if (res.matchedCount === 0) {
      if (filter !== keyOnly && (await coll.findOne(keyOnly, { maxTimeMS: READ_MAX_TIME_MS, signal }))) {
        throw new CrudError("Row was modified by someone else since you loaded it (or no longer exists)", 409);
      }
      throw new CrudError("Row not found", 404);
    }
    logAudit({
      ...(actor !== undefined && { actor }),
      action: "update",
      sql: `updateOne ${conn.database}.${table.name}`,
      connections: [conn.id],
      rowCount: 1,
    });
    const updated = await coll.findOne(keyOnly, { maxTimeMS: READ_MAX_TIME_MS, signal });
    if (!updated) throw new CrudError("Row not found", 404);
    flattenPromotedColumns(updated, overrides);
    const serialized = serializeDoc(updated, timezone);
    await history.save({
      connectionId: conn.id,
      schema: table.schema,
      table: table.name,
      pk,
      action: "update",
      data: beforeSerialized,
      actor,
    });
    tableBus.publishRow(
      { connectionId: conn.id, schema: table.schema, table: table.name },
      {
        type: "row",
        action: "update",
        pk,
        ...(actor !== undefined && { actor }),
      },
    );
    return serialized;
  } catch (e) {
    if (e instanceof CrudError) throw e;
    throw friendlyError(e);
  }
}

export async function mongoDeleteRow(
  conn: ConnectionConfig,
  table: SchemaTable,
  pk: Record<string, unknown>,
  { signal, actor }: WriteOptions,
) {
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  assertNotAborted(signal);
  const filter = keyFilter(table, pk);
  const db = await getMongoDb(conn, "write");
  const coll = db.collection(table.name);
  try {
    const before = await history.before(() => coll.findOne(filter, { maxTimeMS: READ_MAX_TIME_MS, signal }), signal);
    if (before) flattenPromotedColumns(before, await getColumnOverrides(conn.id, table.schema, table.name));
    const beforeSerialized = before ? serializeDoc(before, await requestTimezone()) : null;
    const res = await coll.deleteOne(filter, { maxTimeMS: WRITE_MAX_TIME_MS });
    if (res.deletedCount === 0) throw new CrudError("Row not found", 404);
    logAudit({
      ...(actor !== undefined && { actor }),
      action: "delete",
      sql: `deleteOne ${conn.database}.${table.name}`,
      connections: [conn.id],
      rowCount: res.deletedCount,
    });
    await history.save({
      connectionId: conn.id,
      schema: table.schema,
      table: table.name,
      pk,
      action: "delete",
      data: beforeSerialized,
      actor,
    });
    tableBus.publishRow(
      { connectionId: conn.id, schema: table.schema, table: table.name },
      {
        type: "row",
        action: "delete",
        pk,
        ...(actor !== undefined && { actor }),
      },
    );
    return { deleted: res.deletedCount };
  } catch (e) {
    if (e instanceof CrudError) throw e;
    throw friendlyError(e);
  }
}

interface MongoOpError {
  code?: number;
  message?: string;
}

function friendlyError(e: unknown): CrudError {
  if (e instanceof CrudError) return e;
  const err = e as MongoOpError;
  if (err.code === 11000) return new CrudError("A record with these values already exists (duplicate key)", 409);
  if (err.message && /not primary/i.test(err.message)) {
    return new CrudError(
      "MongoDB connected host is a secondary node and cannot accept writes. Connect to the primary node or specify replicaSet in options.",
      400,
    );
  }
  return new CrudError(err.message ?? String(e), 400);
}
