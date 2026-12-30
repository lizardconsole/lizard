import type { ConnectionConfig, SchemaTable, TableInfo } from "@/lib/types";
import type { MatchTarget } from "@/lib/data/search-match";
import { matchTargetFor, matchesTerm } from "@/lib/data/search-match";
import { primaryKeyColumnsFor } from "@/app/api/data/table-columns";
import { getMongoDb, READ_MAX_TIME_MS } from "./client";
import { serializeDoc } from "@/lib/mongo";
import { coerceValue } from "./filters";
import { escapeRegex } from "@/lib/database/query";
import { requestTimezone } from "@/lib/timezone";

type MongoFilter = Record<string, unknown>;

export function buildMongoMatchFilter(table: TableInfo, target: MatchTarget, term: string): MongoFilter | null {
  if (target.columns.length === 0) return null;
  const escaped = escapeRegex(term);
  const ors = target.columns.map(({ col, mode }) => {
    if (mode === "exact") {
      return { [col.name]: coerceValue(table, col.name, term) };
    }
    return {
      $or: [{ [col.name]: { $regex: `^${escaped}`, $options: "i" } }, { [col.name]: { $regex: `\\s${escaped}`, $options: "i" } }],
    };
  });
  return ors.length === 1 && ors[0] ? ors[0] : { $or: ors };
}

export async function buildMongoSearchFilter(conn: ConnectionConfig, table: SchemaTable, term: string): Promise<MongoFilter | null> {
  const t = term.trim();
  if (!t) return null;
  const target = matchTargetFor(table, t, await primaryKeyColumnsFor(conn, table));
  return buildMongoMatchFilter(table, target, t);
}

export interface MongoSearchHit {
  matchedColumn: string;
  value: string;
  pk: Record<string, unknown>;
}

export async function searchOneMongoCollection(
  conn: ConnectionConfig,
  table: TableInfo,
  key: string[],
  target: MatchTarget,
  term: string,
  limit: number,
): Promise<MongoSearchHit[]> {
  const filter = buildMongoMatchFilter(table, target, term);
  if (!filter) return [];

  const projection: Record<string, 1> = {};
  for (const k of key) projection[k] = 1;
  for (const { col } of target.columns) projection[col.name] = 1;

  const db = await getMongoDb(conn, "read");
  const coll = db.collection(table.name);
  const docs = await coll.find(filter, { projection, maxTimeMS: READ_MAX_TIME_MS }).limit(limit).toArray();
  const timezone = await requestTimezone();

  return docs.map((doc) => {
    const row = serializeDoc(doc, timezone);
    const pk: Record<string, unknown> = {};
    for (const k of key) pk[k] = row[k];
    const matchedColumn =
      target.columns.find(({ col, mode }) => matchesTerm(String(row[col.name] ?? ""), term, mode))?.col.name ??
      target.columns[0]?.col.name ??
      "";
    return { matchedColumn, value: String(row[matchedColumn] ?? ""), pk };
  });
}
