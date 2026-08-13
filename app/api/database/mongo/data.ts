// MongoDB data/CRUD service — the document-store counterpart to the relational
// SQL path in app/api/data/crud.ts. It is a *separate* implementation (Phase 9
// decision 2: Mongo is not an extension of the relational base): the shared
// crud.ts dispatches here by engine, and these functions return the exact same
// shapes its route handlers already consume, so browse/CRUD stay uniform.
//
// Safety model: reads use only find/aggregate (never a write op) through the
// read client and carry a maxTimeMS budget; writes go through the write client,
// which requires write credentials. Field names are validated against the
// sampled catalog before use; values are coerced to their BSON type.
import type { Document } from "mongodb";
import type { ConnectionConfig, ColumnOverride, FkLabels, TableInfo } from "@/lib/types";
import type { ListParams, GroupedListParams, ExportSpec } from "@/app/api/data/crud";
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
import { getMongoDb, READ_MAX_TIME_MS, WRITE_MAX_TIME_MS } from "./client";
import { serializeDoc, serializeValue, coerceWriteValue } from "./bson";
import { buildMongoFilter, andFilters, coerceValue, escapeRegex } from "./filters";
import { buildMongoSearchFilter } from "./search";
import { requestTimezone } from "@/lib/timezone";
import { getPath } from "@/lib/utils";

// Promoted nested-path columns (see column-overrides-editor.tsx's "Add
// column" and useTableMeta.tsx's promotion pass) need their value flattened
// onto the raw doc before serialization: a grid/record-editor cell reads
// `row[colName]` (a flat bracket lookup), but the real value lives nested
// (doc.account.id), not under a literal "account.id" key, until this runs.
// Mutates in place — safe since callers always own a doc fresh off the wire.
function flattenPromotedColumns(doc: Document, overrides: ColumnOverride[]): void {
  for (const o of overrides) {
    if (o.extra.virtual) (doc as Record<string, unknown>)[o.column] = getPath(doc, o.column);
  }
}

// Y-M-D calendar key in the given zone, matching the relational path's
// date_trunc/DATE()-derived "YYYY-MM-DD 00:00:00" day key (table-views.tsx
// parses it back with `new Date(key)`). Not toISOString(): that's always
// UTC, so a $dateTrunc day boundary computed in a non-UTC zone would key
// under the wrong calendar day.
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
// crud.ts imports this module only via a runtime dynamic import (never at its
// top level), so this static import back into it is fully evaluated by the time
// any function here runs — no load-order cycle — and reusing CrudError means
// lib/api.ts's `fail()` maps our errors to the right HTTP status.
import { CrudError, fetchFkLabels } from "@/app/api/data/crud";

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

// Columns hidden in the grid, to drop from a list projection (matches
// selectColumnsFor's intent in crud.ts). Keys always kept so editing works.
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

// Sort spec: explicit sort, else newest-first by _id (an ObjectId encodes its
// creation time, so descending _id ≈ most recent first — the same intent as the
// relational path's "last indexed timestamp, desc" default).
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

// ---------- list ----------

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

  // The driver honors `signal` natively (unlike the SQL pools, no connection
  // to destroy by hand) — a superseded filter/sort or a navigated-away-from
  // table drops the in-flight find instead of running it to completion.
  const docs = await coll
    .find(where, { projection, maxTimeMS: READ_MAX_TIME_MS, signal })
    .sort(sortSpec(table, params.sort, params.sortDir))
    .skip(skip)
    .limit(pageSize + 1)
    .toArray();

  const hasMore = docs.length > pageSize;
  const pageDocs = hasMore ? docs.slice(0, pageSize) : docs;
  for (const d of pageDocs) flattenPromotedColumns(d, overrides);
  const rows = pageDocs.map((d) => serializeDoc(d, timezone));

  // Exact count for modest collections, the cheap estimate for large unfiltered
  // ones, and no count at all for a large *filtered* browse — same rule as the
  // relational path (listRows in crud.ts). Counting there anyway was the
  // expensive case: countDocuments has to walk every matching document, on
  // every page, and blowing the maxTimeMS budget failed the whole browse
  // instead of just leaving the total unknown, which the UI already handles.
  let total: number | null = null;
  if (table.rowEstimate < 100_000) {
    total = await coll.countDocuments(where, { maxTimeMS: READ_MAX_TIME_MS, signal });
  } else if (Object.keys(where).length === 0) {
    total = table.rowEstimate;
  }

  // A document store has no declared relationships of its own, but a virtual
  // FK can still point from a Mongo column to any other table/connection
  // (relational or Mongo) — resolve those the same way the relational path does.
  const fkLabels = await fetchFkLabels(conn, table, rows);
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

  // Calendar (day grouping): count per day in one grouped pass (no $push of
  // every document into memory), then fetch each day's top-N via a bounded
  // range query on the date field — the document-store twin of the relational
  // per-day fetch. The calendar only offers indexed date fields, so each
  // range find rides that index.
  if (params.groupKind === "day") {
    const grouped = await coll
      .aggregate(
        [
          { $match: where },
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
    // Keyed exactly like the relational path's day key ("YYYY-MM-DD 00:00:00",
    // what date_trunc/DATE() produce), because the client parses these with
    // `new Date(key)` and reads local calendar parts off it (table-views.tsx).
    // A bare toISOString() carries a Z, so its midnight-UTC key landed on the
    // previous day for every viewer west of UTC and the day's count went to a
    // cell that isn't the one $dateTrunc grouped it into.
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

  // Kanban (value grouping): a small number of low-cardinality groups, so the
  // $push/$slice top-N per group is fine here.
  const rows = await coll
    .aggregate(
      [
        { $match: where },
        { $sort: sort },
        { $group: { _id: `$${params.groupBy}`, docs: { $push: "$$ROOT" }, count: { $sum: 1 } } },
        // $group emits groups in no defined order, so capping straight after it
        // showed an arbitrary — and unstable between refreshes — subset of
        // kanban columns. Order by group key first, matching the relational
        // path's `ORDER BY <groupExpr> LIMIT maxGroups`.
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

  // Kanban cards resolve FK labels (day grouping returned above), matching
  // listGroupedRows's relational counterpart.
  const fkLabels = await fetchFkLabels(conn, table, outRows);
  return { rows: outRows, groupCounts, fkLabels };
}

// Chunked (bounded skip/limit pages) Mongo counterpart to crud.ts's
// runExport — same idea, same reason: an export can't buffer millions of
// documents in memory, and closing the tab should actually stop the cursor,
// not just stop waiting on it (the driver honors `signal` natively here, no
// connection-destroy trick needed the way the SQL pools require).
//
// Mongo has no SQL-style SELECT-list narrowing — a projection doesn't reduce
// disk I/O the way dropping columns from a relational SELECT does, since a
// document is stored and read as one BSON blob regardless — so the column
// selection is applied after fetching full (promoted-column-flattened,
// label-merged) rows, same place the relational path's already-narrowed
// SELECT result lands.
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
      const fkLabels = await fetchFkLabels(conn, table, pageRows);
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

// ---------- single row ----------

// Build a Mongo filter from a validated key object (usually { _id }).
function keyFilter(table: TableInfo, key: Record<string, unknown>): Record<string, unknown> {
  const cols = Object.keys(key);
  if (cols.length === 0) throw new CrudError("No lookup key provided");
  const filter: Record<string, unknown> = {};
  for (const col of cols) {
    assertColumn(table, col);
    // Every key part goes through the same BSON coercion the filter path uses.
    // Passing non-_id parts through raw meant a lookup on any other typed
    // column — an ObjectId-valued reference, a date, a number arriving as a
    // JSON string — silently matched nothing. getRow accepts any validated
    // column as a key (see lookupWhere in crud.ts), so that's a real shape.
    filter[col] = coerceValue(table, col, key[col]);
  }
  return filter;
}

export async function mongoGetRow(conn: ConnectionConfig, table: TableInfo, key: Record<string, unknown>) {
  const db = await getMongoDb(conn, "read");
  const coll = db.collection(table.name);
  const doc = await coll.findOne(keyFilter(table, key), { maxTimeMS: READ_MAX_TIME_MS });
  if (!doc) throw new CrudError("Row not found", 404);
  flattenPromotedColumns(doc, getColumnOverrides(conn.id, table.schema, table.name));
  const row = serializeDoc(doc, await requestTimezone());
  const fkLabels = await fetchFkLabels(conn, table, [row]);
  return { row, fkLabels };
}

// Distinct existing values of a text-like column, for autocomplete widgets.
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
  // Grouped, sorted and limited server-side — the twin of the relational
  // `SELECT DISTINCT ... ORDER BY 1 LIMIT n`. `distinct` returned *every*
  // distinct value in the collection before slicing 20 off the front: no
  // ordering at all (so the same prefix suggested different values run to run),
  // and on a high-cardinality field the reply blows the 16MB BSON limit and
  // throws rather than degrading.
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

// Tag-widget distinct values: flatten array-valued fields across documents.
export async function mongoDistinctColumnValues(
  conn: ConnectionConfig,
  table: TableInfo,
  column: string,
  search: string,
): Promise<string[]> {
  assertColumn(table, column);
  const db = await getMongoDb(conn, "read");
  const coll = db.collection(table.name);
  // Bounded to a 500-document sample, like the relational twin
  // (distinctColumnValues in crud.ts) — an unbounded `distinct` over a large
  // collection has no limit to give it and can exceed the 16MB reply cap.
  // $unwind flattens array-valued tag fields and passes scalars through.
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

// ---------- writes ----------

// Coerce a payload's known columns to their BSON types; unknown fields (a
// schemaless document may carry extras the create form surfaced) pass
// through. findColumn, not a bare `table.columns.find`: a promoted column
// (see column-overrides-editor.tsx's "Add column") that introspection did
// `table.columns` alone silently dropped that and wrote every promoted
// field's value uncoerced.
function coercePayload(table: TableInfo, data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    out[k] = coerceWriteValue(v, findColumn(table, k)?.udtName);
  }
  return out;
}

// insertOne (unlike updateOne's $set) has no dot-notation semantics of its
// own — a literal "account.id" key would insert an actual field named that,
// not the nested { account: { id } } structure everything else in the app
// expects (introspection, fkLabels, the read-side flattening in this file).
// A promoted column's payload key needs converting to real nesting before an
// insert; mongoUpdateRow needs no such treatment — $set's dot-notation
// already means "touch just this leaf," which is exactly the behavior
// wanted there (converting it to nested form would instead replace the
// whole parent subdocument, wiping any sibling fields not in this payload).
function nestDottedKeys(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (!k.includes(".")) {
      out[k] = v;
      continue;
    }
    const segs = k.split(".");
    let cur = out;
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i];
      if (typeof cur[seg] !== "object" || cur[seg] === null || Array.isArray(cur[seg])) cur[seg] = {};
      cur = cur[seg] as Record<string, unknown>;
    }
    cur[segs[segs.length - 1]] = v;
  }
  return out;
}

export async function mongoCreateRow(
  conn: ConnectionConfig,
  table: TableInfo,
  data: Record<string, unknown>,
  actor?: string,
) {
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  const doc = nestDottedKeys(coercePayload(table, data));
  // Let the server assign _id when it's absent or blank.
  if (doc._id == null || doc._id === "") delete doc._id;
  // Same guard the relational createRow applies, instead of quietly inserting
  // an empty document.
  if (Object.keys(doc).length === 0) throw new CrudError("No writable columns in payload");
  const db = await getMongoDb(conn, "write");
  const coll = db.collection(table.name);
  try {
    const res = await coll.insertOne(doc, { maxTimeMS: WRITE_MAX_TIME_MS });
    logAudit({
      actor,
      action: "create",
      sql: `insertOne ${table.schema}.${table.name}`,
      connections: [conn.id],
      rowCount: 1,
    });
    const inserted = await coll.findOne({ _id: res.insertedId }, { maxTimeMS: READ_MAX_TIME_MS });
    const timezone = await requestTimezone();
    const overrides = getColumnOverrides(conn.id, table.schema, table.name);
    const result = inserted ?? { ...doc, _id: res.insertedId };
    flattenPromotedColumns(result, overrides);
    return serializeDoc(result, timezone);
  } catch (e) {
    throw friendlyError(e);
  }
}

const IMPORT_ROW_LIMIT = 5000;

export async function mongoBulkInsert(
  conn: ConnectionConfig,
  table: TableInfo,
  rows: Record<string, unknown>[],
  actor?: string,
): Promise<{ inserted: number; errors: { row: number; message: string }[] }> {
  if (rows.length === 0) return { inserted: 0, errors: [] };
  if (rows.length > IMPORT_ROW_LIMIT) throw new CrudError(`Import is capped at ${IMPORT_ROW_LIMIT} rows per request`);
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  const db = await getMongoDb(conn, "write");
  const coll = db.collection(table.name);
  const errors: { row: number; message: string }[] = [];
  let inserted = 0;
  // ordered:false so one bad document doesn't abort the rest.
  const docs = rows.map((r) => {
    const d = nestDottedKeys(coercePayload(table, r));
    if (d._id == null || d._id === "") delete d._id;
    return d;
  });
  try {
    const res = await coll.insertMany(docs, { ordered: false, maxTimeMS: WRITE_MAX_TIME_MS });
    inserted = res.insertedCount;
  } catch (e: unknown) {
    // A BulkWriteError still reports how many succeeded plus per-index errors.
    const err = e as { insertedCount?: number; writeErrors?: { index: number; errmsg?: string }[] };
    inserted = err.insertedCount ?? 0;
    for (const we of err.writeErrors ?? []) errors.push({ row: we.index, message: we.errmsg ?? "insert failed" });
    if (!err.writeErrors) throw friendlyError(e);
  }
  logAudit({
    actor,
    action: "import",
    sql: `insertMany ${table.schema}.${table.name} (${inserted} rows)`,
    connections: [conn.id],
    rowCount: inserted,
  });
  return { inserted, errors };
}

export async function mongoUpdateRow(
  conn: ConnectionConfig,
  table: TableInfo,
  pk: Record<string, unknown>,
  data: Record<string, unknown>,
  expectedUpdatedAt?: string,
  actor?: string,
) {
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  const keyOnly = keyFilter(table, pk);
  const payload = coercePayload(table, data);
  // Never rewrite _id.
  delete payload._id;
  // `$set: {}` is a server-side parse error ("'$set' is empty"), which surfaced
  // as a cryptic 400. The relational path rejects this payload up front.
  if (Object.keys(payload).length === 0) throw new CrudError("No writable columns in payload");
  // Optimistic concurrency, the document-store twin of updateRow's WHERE-clause
  // timestamp comparison (app/api/data/crud.ts): fold the expected value into
  // the filter so a row someone else has since touched simply doesn't match.
  // A Date compares at millisecond precision, the same granularity the SQL path
  // truncates to, and the sampler records Mongo date fields as "timestamp" so
  // findUpdatedAtColumn recognizes them.
  const updatedAtCol = findUpdatedAtColumn(table.columns);
  const expected = expectedUpdatedAt && updatedAtCol ? new Date(expectedUpdatedAt) : null;
  const filter = expected && !isNaN(expected.getTime()) ? { ...keyOnly, [updatedAtCol!]: expected } : keyOnly;
  const db = await getMongoDb(conn, "write");
  const coll = db.collection(table.name);
  try {
    const res = await coll.updateOne(filter, { $set: payload }, { maxTimeMS: WRITE_MAX_TIME_MS });
    if (res.matchedCount === 0) {
      if (filter !== keyOnly && (await coll.findOne(keyOnly, { maxTimeMS: READ_MAX_TIME_MS }))) {
        throw new CrudError("Row was modified by someone else since you loaded it (or no longer exists)", 409);
      }
      throw new CrudError("Row not found", 404);
    }
    logAudit({
      actor,
      action: "update",
      sql: `updateOne ${table.schema}.${table.name}`,
      connections: [conn.id],
      rowCount: 1,
    });
    // Read back by key alone: the write may well have just changed the very
    // timestamp the concurrency filter matched on.
    const updated = await coll.findOne(keyOnly, { maxTimeMS: READ_MAX_TIME_MS });
    if (!updated) throw new CrudError("Row not found", 404);
    flattenPromotedColumns(updated, getColumnOverrides(conn.id, table.schema, table.name));
    return serializeDoc(updated, await requestTimezone());
  } catch (e) {
    if (e instanceof CrudError) throw e;
    throw friendlyError(e);
  }
}

export async function mongoDeleteRow(
  conn: ConnectionConfig,
  table: TableInfo,
  pk: Record<string, unknown>,
  actor?: string,
) {
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  const filter = keyFilter(table, pk);
  const db = await getMongoDb(conn, "write");
  const coll = db.collection(table.name);
  try {
    const res = await coll.deleteOne(filter, { maxTimeMS: WRITE_MAX_TIME_MS });
    if (res.deletedCount === 0) throw new CrudError("Row not found", 404);
    logAudit({
      actor,
      action: "delete",
      sql: `deleteOne ${table.schema}.${table.name}`,
      connections: [conn.id],
      rowCount: res.deletedCount,
    });
    return { deleted: res.deletedCount };
  } catch (e) {
    if (e instanceof CrudError) throw e;
    throw friendlyError(e);
  }
}

// Map common MongoDB write errors to friendly messages.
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
