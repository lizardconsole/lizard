import type { ColumnPair } from "@/lib/types/options";
import type { ConnectionConfig, TableInfo } from "@/lib/types";
import { getMongoDb, READ_MAX_TIME_MS } from "./client";
import { serializeValue } from "@/lib/mongo";
import { coerceValue } from "./filters";
import { requestTimezone } from "@/lib/timezone";
import { getPath } from "@/lib/utils";

interface RelationConstant {
  toColumn: string;
  side?: "source" | "target";
  value: string;
}

export async function mongoFkLookup(
  targetConn: ConnectionConfig,
  table: string,
  targetTable: TableInfo,
  pairs: ColumnPair[],
  tuples: unknown[][],
  targetConstants: RelationConstant[],
  display: string,
  keySep: string,
): Promise<Map<string, string>> {
  const coerceForCol = (col: string, v: unknown) => coerceValue(targetTable, col, v);

  const orClauses: Record<string, unknown>[] = tuples.map((tuple) => {
    const single = pairs.length === 1 ? pairs[0] : undefined;
    if (single) return { [single.to]: coerceForCol(single.to, tuple[0]) };
    const and: Record<string, unknown> = {};
    pairs.forEach((p, i) => (and[p.to] = coerceForCol(p.to, tuple[i])));
    return and;
  });
  const [firstClause] = orClauses;
  if (!firstClause) return new Map();

  const baseFilter: Record<string, unknown> = orClauses.length === 1 ? firstClause : { $or: orClauses };
  const constFilter: Record<string, unknown> = {};
  for (const c of targetConstants) constFilter[c.toColumn] = coerceForCol(c.toColumn, c.value);
  const filter: Record<string, unknown> = targetConstants.length > 0 ? { $and: [baseFilter, constFilter] } : baseFilter;

  const db = await getMongoDb(targetConn, "read");
  const coll = db.collection(table);
  const projection: Record<string, 1> = { [display]: 1 };
  for (const p of pairs) projection[p.to] = 1;

  const docs = await coll
    .find(filter, { projection, maxTimeMS: READ_MAX_TIME_MS })
    .limit(tuples.length + 50)
    .toArray();

  const timezone = await requestTimezone();
  const keyToLabel = new Map<string, string>();
  for (const doc of docs) {
    const label = getPath(doc, display);
    if (label == null) continue;
    const key = pairs.map((p) => String(serializeValue(getPath(doc, p.to), timezone) ?? "")).join(keySep);
    keyToLabel.set(key, String(serializeValue(label, timezone)));
  }
  return keyToLabel;
}
