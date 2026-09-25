import type { Document } from "mongodb";
import { isSmallTable, isRowEstimateKnown } from "@/lib/row-estimate";
import { EXACT_COUNT_ROW_LIMIT } from "@/config/database";
import type { ConnectionConfig, ColumnOverride, FkLabels, TableInfo } from "@/lib/types";
import type { ListParams, GroupedListParams, ExportSpec, WriteOptions } from "@/app/api/data/crud";
import type { FilterCondition, Combinator } from "@/lib/data/filters";
import { fkLabelFor } from "@/lib/data/fk-labels";
import { createRowWriter } from "@/lib/exports/writers";
import { EXPORT_ROW_LIMIT, EXPORT_CHUNK_SIZE } from "@/config";
import {
  effectiveKey,
  findColumn,
  findUpdatedAtColumn,
  guessDisplayColumn,
  hasColumn,
} from "@/lib/introspect/heuristics";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { getColumnOverrides, listTableOverridesForConnection, logAudit } from "@/lib/metadata/store";
import { history } from "@/lib/metadata/history";
import { publishRowEvent } from "@/lib/live-broadcast";
import { getMongoDb, READ_MAX_TIME_MS, WRITE_MAX_TIME_MS } from "./client";
import { serializeDoc, serializeValue, coerceWriteValue } from "./bson";
import { buildMongoFilter, andFilters, coerceValue, escapeRegex } from "./filters";
import { buildMongoSearchFilter } from "./search";
import { requestTimezone } from "@/lib/timezone";
import { getPath } from "@/lib/utils";

function flattenPromotedColumns(doc: Document, overrides: ColumnOverride[]): void {
  for (const o of overrides) {
    if (o.extra.virtual) (doc as Record<string, unknown>)[o.column] = getPath(doc, o.column);
  }
}

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new CrudError("Request cancelled before the write started", 499);
}

function pkFromRow(table: TableInfo, row: Record<string, unknown>): Record<string, unknown> {
  const pk: Record<string, unknown> = {};
  for (const col of effectiveKey(table)) pk[col] = row[col];
  return pk;
}

function dayKeyInZone(d: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "01";
  return `${get("year")}-${get("month")}-${get("day")} 00:00:00`;
}
import { fetchFkLabels } from "@/app/api/data/crud";
import { CrudError } from "@/lib/errors";

function assertColumn(table: TableInfo, column: string): void {
  if (!hasColumn(table, column)) {
    throw new CrudError(`Unknown column: ${column}`);
  }
}

export function mongoDisplayColumn(conn: ConnectionConfig, table: TableInfo): string | null {
  const override = resolveTableOverride(listTableOverridesForConnection(conn.id), conn.id, table.schema, table.name);
  if (override?.displayColumn && table.columns.some((c) => c.name === override.displayColumn)) {
    return override.displayColumn;
  }
  return guessDisplayColumn(table);
}

function gridProjection(
  conn: ConnectionConfig,
  table: TableInfo,
  keep: (string | null)[],
): Record<string, 0 | 1> | undefined {
  const overrides = getColumnOverrides(conn.id, table.schema, table.name);
  const prunable = overrides.filter((o) => o.hidden || o.hiddenInGrid).map((o) => o.column);
  if (prunable.length === 0) return undefined;
  const keepSet = new Set(keep.filter((c): c is string => !!c));
  const projection: Record<string, 0 | 1> = {};
  for (const col of prunable) {
    if (!keepSet.has(col)) projection[col] = 0;
  }
  return Object.keys(projection).length > 0 ? projection : undefined;
}

function sortSpec(table: TableInfo, sort?: string, sortDir?: "asc" | "desc"): Record<string, 1 | -1> {
  if (sort && hasColumn(table, sort)) {
    return { [sort]: sortDir === "desc" ? -1 : 1 };
  }
  return { _id: -1 };
}

function whereFor(
  conn: ConnectionConfig,
  table: TableInfo,
  filters?: FilterCondition[],
  combinator?: Combinator,
  search?: string,
) {
  const filter = buildMongoFilter(table, filters ?? [], combinator ?? "and");
  const searchFilter = search ? buildMongoSearchFilter(conn, table, search) : null;
  return andFilters(filter, searchFilter);
}

export async function mongoListRows(conn: ConnectionConfig, table: TableInfo, params: ListParams, signal: AbortSignal) {
  const timezone = await requestTimezone();
  const overrides = getColumnOverrides(conn.id, table.schema, table.name);
  const db = await getMongoDb(conn, "read");
  const coll = db.collection(table.name);
  const where = whereFor(conn, table, params.filters, params.combinator, params.search);
  const pageSize = Math.min(Math.max(params.pageSize, 1), 200);
  const skip = Math.max(params.page, 0) * pageSize;
  const projection = gridProjection(conn, table, [
    ...effectiveKey(table),
    mongoDisplayColumn(conn, table),
    params.sort ?? null,
  ]);

  const docs = await coll
    .find(where, { ...(projection && { projection }), maxTimeMS: READ_MAX_TIME_MS, signal })
    .sort(sortSpec(table, params.sort, params.sortDir))
    .skip(skip)
    .limit(pageSize + 1)
    .toArray();

  const hasMore = docs.length > pageSize;
  const pageDocs = hasMore ? docs.slice(0, pageSize) : docs;
  for (const d of pageDocs) flattenPromotedColumns(d, overrides);
  const rows = pageDocs.map((d) => serializeDoc(d, timezone));

  let total: number | null = null;
  if (isSmallTable(table.rowEstimate, EXACT_COUNT_ROW_LIMIT)) {
    total = await coll.countDocuments(where, { maxTimeMS: READ_MAX_TIME_MS, signal });
  } else if (Object.keys(where).length === 0 && isRowEstimateKnown(table.rowEstimate)) {
    total = table.rowEstimate;
  }

  const fkLabels = await fetchFkLabels(conn, table, rows, { signal });
  return { rows, hasMore, total, fkLabels };
}

export async function mongoListGroupedRows(
  conn: ConnectionConfig,
  table: TableInfo,
  params: GroupedListParams,
  signal: AbortSignal,
) {
  assertColumn(table, params.groupBy);
  const timezone = await requestTimezone();
  const overrides = getColumnOverrides(conn.id, table.schema, table.name);
  const db = await getMongoDb(conn, "read");
  const coll = db.collection(table.name);
  const where = whereFor(conn, table, params.filters, params.combinator, params.search);
  const perGroup = Math.min(Math.max(params.perGroup, 1), 200);
  const maxGroups = Math.min(Math.max(params.maxGroups ?? 50, 1), 200);
  const sort = sortSpec(table, params.sort, params.sortDir);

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
    const grouped = await coll
      .aggregate(
        [
          { $match: dayMatch },
          {
            $group: {
              _id: { $dateTrunc: { date: `$${params.groupBy}`, unit: "day", timezone } },
              count: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
          { $limit: maxGroups },
        ],
        { maxTimeMS: READ_MAX_TIME_MS, allowDiskUse: true, signal },
      )
      .toArray();
    const days = grouped.filter((g) => g._id instanceof Date) as { _id: Date; count: number }[];
    const groupCounts: Record<string, number> = {};
    for (const g of days) groupCounts[dayKeyInZone(g._id, timezone)] = g.count;

    const perDay = await Promise.all(
      days.map(async (g) => {
        const start = g._id;
        const end = new Date(start.getTime() + 86_400_000);
        const dayFilter = andFilters(where, { [params.groupBy]: { $gte: start, $lt: end } });
        const docs = await coll
          .find(dayFilter, { maxTimeMS: READ_MAX_TIME_MS, signal })
          .sort(sort)
          .limit(perGroup)
          .toArray();
        for (const d of docs) flattenPromotedColumns(d, overrides);
        return docs.map((d) => serializeDoc(d, timezone));
      }),
    );
    return { rows: perDay.flat(), groupCounts, fkLabels: {} as FkLabels };
  }

  const rows = await coll
    .aggregate(
      [
        { $match: where },
        { $sort: sort },
        { $group: { _id: `$${params.groupBy}`, docs: { $push: "$$ROOT" }, count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
        { $limit: maxGroups },
        { $project: { docs: { $slice: ["$docs", perGroup] }, count: 1 } },
      ],
      { maxTimeMS: READ_MAX_TIME_MS, allowDiskUse: true, signal },
    )
    .toArray();

  const outRows: Record<string, unknown>[] = [];
  const groupCounts: Record<string, number> = {};
  for (const g of rows) {
    const keyVal = g._id;
    const key =
      keyVal == null ? "" : keyVal instanceof Date ? String(serializeValue(keyVal, timezone)) : String(keyVal);
    groupCounts[key] = g.count as number;
    for (const doc of g.docs as Record<string, unknown>[]) {
      flattenPromotedColumns(doc, overrides);
      outRows.push(serializeDoc(doc, timezone));
    }
  }

  const fkLabels = await fetchFkLabels(conn, table, outRows, { signal });
  return { rows: outRows, groupCounts, fkLabels };
}

export async function runMongoExport(
  conn: ConnectionConfig,
  table: TableInfo,
  spec: ExportSpec,
  sink: NodeJS.WritableStream,
  signal: AbortSignal,
  onProgress?: (rowsWritten: number) => void,
): Promise<{ rowCount: number; truncated: boolean }> {
  const timezone = await requestTimezone();
  const overrides = getColumnOverrides(conn.id, table.schema, table.name);
  const db = await getMongoDb(conn, "read");
  const coll = db.collection(table.name);
  const where = whereFor(conn, table, spec.filters, spec.combinator, spec.search);
  const sort = sortSpec(table, spec.sort, spec.sortDir);

  const validNames = new Set(table.columns.map((c) => c.name));
  const requested = spec.columns.filter((c) => validNames.has(c));
  const baseColumns = requested.length > 0 ? requested : table.columns.map((c) => c.name);
  const outputColumns = baseColumns.flatMap((c) => (spec.labelColumns.includes(c) ? [c, `${c} (label)`] : [c]));
  const rowLimit = Math.min(spec.rowLimit, EXPORT_ROW_LIMIT);
  const writer = createRowWriter(spec.format, sink, outputColumns);

  let rowCount = 0;
  let truncated = false;
  for (let offset = 0; ; offset += EXPORT_CHUNK_SIZE) {
    if (signal.aborted) throw new Error("Query cancelled");
    const remaining = rowLimit - rowCount;
    if (remaining <= 0) {
      truncated = true;
      break;
    }
    const pageSize = Math.min(EXPORT_CHUNK_SIZE, remaining);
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
    writer.writeRows(narrowedRows);
    rowCount += pageRows.length;
    onProgress?.(rowCount);
    if (!hasMore) break;
  }
  writer.close();
  return { rowCount, truncated };
}

function keyFilter(table: TableInfo, key: Record<string, unknown>): Record<string, unknown> {
  const cols = Object.keys(key);
  if (cols.length === 0) throw new CrudError("No lookup key provided");
  const filter: Record<string, unknown> = {};
  for (const col of cols) {
    assertColumn(table, col);
    filter[col] = coerceValue(table, col, key[col]);
  }
  return filter;
}

export async function mongoGetRow(
  conn: ConnectionConfig,
  table: TableInfo,
  key: Record<string, unknown>,
  signal: AbortSignal,
) {
  const db = await getMongoDb(conn, "read");
  const coll = db.collection(table.name);
  const doc = await coll.findOne(keyFilter(table, key), { maxTimeMS: READ_MAX_TIME_MS, signal });
  if (!doc) throw new CrudError("Row not found", 404);
  flattenPromotedColumns(doc, getColumnOverrides(conn.id, table.schema, table.name));
  const row = serializeDoc(doc, await requestTimezone());
  const fkLabels = await fetchFkLabels(conn, table, [row], { signal });
  return { row, fkLabels };
}

export async function mongoColumnSuggestions(
  conn: ConnectionConfig,
  table: TableInfo,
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
    .aggregate<{ _id: unknown }>(
      [
        { $match: match },
        { $unwind: `$${column}` },
        { $group: { _id: `$${column}` } },
        { $sort: { _id: 1 } },
        { $limit: limit },
      ],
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
  table: TableInfo,
  column: string,
  search: string,
): Promise<string[]> {
  assertColumn(table, column);
  const db = await getMongoDb(conn, "read");
  const coll = db.collection(table.name);
  const sampled = await coll
    .aggregate<{ _id: unknown }>(
      [
        { $match: { [column]: { $ne: null } } },
        { $limit: 500 },
        { $unwind: `$${column}` },
        { $group: { _id: `$${column}` } },
      ],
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

function coercePayload(table: TableInfo, data: Record<string, unknown>): Record<string, unknown> {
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
  table: TableInfo,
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
      sql: `insertOne ${table.schema}.${table.name}`,
      connections: [conn.id],
      rowCount: 1,
    });
    const inserted = await coll.findOne({ _id: res.insertedId }, { maxTimeMS: READ_MAX_TIME_MS, signal });
    const timezone = await requestTimezone();
    const overrides = getColumnOverrides(conn.id, table.schema, table.name);
    const result = inserted ?? { ...doc, _id: res.insertedId };
    flattenPromotedColumns(result, overrides);
    const serialized = serializeDoc(result, timezone);
    history.save({
      connectionId: conn.id,
      schema: table.schema,
      table: table.name,
      pk: pkFromRow(table, serialized),
      action: "create",
      data: serialized,
      actor,
    });
    publishRowEvent(conn.id, table.schema, table.name, {
      type: "row",
      action: "create",
      pk: pkFromRow(table, serialized),
      ...(actor !== undefined && { actor }),
    });
    return serialized;
  } catch (e) {
    throw friendlyError(e);
  }
}

const IMPORT_ROW_LIMIT = 5000;

export async function mongoBulkInsert(
  conn: ConnectionConfig,
  table: TableInfo,
  rows: Record<string, unknown>[],
  { signal, actor }: WriteOptions,
): Promise<{ inserted: number; errors: { row: number; message: string }[] }> {
  if (rows.length === 0) return { inserted: 0, errors: [] };
  if (rows.length > IMPORT_ROW_LIMIT) throw new CrudError(`Import is capped at ${IMPORT_ROW_LIMIT} rows per request`);
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  assertNotAborted(signal);
  const db = await getMongoDb(conn, "write");
  const coll = db.collection(table.name);
  const errors: { row: number; message: string }[] = [];
  let inserted = 0;
  const docs = rows.map((r) => {
    const d = nestDottedKeys(coercePayload(table, r));
    if (d._id == null || d._id === "") delete d._id;
    return d;
  });
  try {
    const res = await coll.insertMany(docs, { ordered: false, maxTimeMS: WRITE_MAX_TIME_MS });
    inserted = res.insertedCount;
  } catch (e: unknown) {
    const err = e as { insertedCount?: number; writeErrors?: { index: number; errmsg?: string }[] };
    inserted = err.insertedCount ?? 0;
    for (const we of err.writeErrors ?? []) errors.push({ row: we.index, message: we.errmsg ?? "insert failed" });
    if (!err.writeErrors) throw friendlyError(e);
  }
  logAudit({
    ...(actor !== undefined && { actor }),
    action: "import",
    sql: `insertMany ${table.schema}.${table.name} (${inserted} rows)`,
    connections: [conn.id],
    rowCount: inserted,
  });
  if (inserted > 0) {
    publishRowEvent(conn.id, table.schema, table.name, { type: "row", action: "bulk", pk: null });
  }
  return { inserted, errors };
}

export async function mongoUpdateRow(
  conn: ConnectionConfig,
  table: TableInfo,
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
    const overrides = getColumnOverrides(conn.id, table.schema, table.name);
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
      sql: `updateOne ${table.schema}.${table.name}`,
      connections: [conn.id],
      rowCount: 1,
    });
    const updated = await coll.findOne(keyOnly, { maxTimeMS: READ_MAX_TIME_MS, signal });
    if (!updated) throw new CrudError("Row not found", 404);
    flattenPromotedColumns(updated, overrides);
    const serialized = serializeDoc(updated, timezone);
    history.save({
      connectionId: conn.id,
      schema: table.schema,
      table: table.name,
      pk,
      action: "update",
      data: beforeSerialized,
      actor,
    });
    publishRowEvent(conn.id, table.schema, table.name, {
      type: "row",
      action: "update",
      pk,
      ...(actor !== undefined && { actor }),
    });
    return serialized;
  } catch (e) {
    if (e instanceof CrudError) throw e;
    throw friendlyError(e);
  }
}

export async function mongoDeleteRow(
  conn: ConnectionConfig,
  table: TableInfo,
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
    if (before) flattenPromotedColumns(before, getColumnOverrides(conn.id, table.schema, table.name));
    const beforeSerialized = before ? serializeDoc(before, await requestTimezone()) : null;
    const res = await coll.deleteOne(filter, { maxTimeMS: WRITE_MAX_TIME_MS });
    if (res.deletedCount === 0) throw new CrudError("Row not found", 404);
    logAudit({
      ...(actor !== undefined && { actor }),
      action: "delete",
      sql: `deleteOne ${table.schema}.${table.name}`,
      connections: [conn.id],
      rowCount: res.deletedCount,
    });
    history.save({
      connectionId: conn.id,
      schema: table.schema,
      table: table.name,
      pk,
      action: "delete",
      data: beforeSerialized,
      actor,
    });
    publishRowEvent(conn.id, table.schema, table.name, {
      type: "row",
      action: "delete",
      pk,
      ...(actor !== undefined && { actor }),
    });
    return { deleted: res.deletedCount };
  } catch (e) {
    if (e instanceof CrudError) throw e;
    throw friendlyError(e);
  }
}

function friendlyError(e: unknown): CrudError {
  if (e instanceof CrudError) return e;
  const err = e as { code?: number; message?: string };
  if (err.code === 11000) return new CrudError("A record with these values already exists (duplicate key)", 409);
  if (err.message && /not primary/i.test(err.message)) {
    return new CrudError(
      "MongoDB connected host is a secondary node and cannot accept writes. Connect to the primary node or specify replicaSet in options.",
      400,
    );
  }
  return new CrudError(err.message ?? String(e), 400);
}
