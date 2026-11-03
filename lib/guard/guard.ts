import type { QueryShape, SqlDialect } from "@/lib/types";
import { MAX_RESULT_ROWS } from "@/config";
import { GuardError } from "./guard-error";

export { GuardError };

export const MAX_ROWS = MAX_RESULT_ROWS;

export interface GuardedSql {
  cleanSql: string;
  wrappedSql: string;
}

export interface GuardSqlOptions {
  maxRows: number | undefined;
  shape?: QueryShape | undefined;
}

export function guardSql(sql: string, _dialect: SqlDialect, { maxRows, shape }: GuardSqlOptions = { maxRows: undefined }): GuardedSql {
  const cleanSql = sql
    .trim()
    .replace(/;+\s*$/g, "")
    .trim();
  if (!cleanSql) throw new GuardError("Empty SQL");
  if (cleanSql.includes(";")) throw new GuardError("Only a single statement is allowed — remove ; from the query");
  const limit = maxRows === undefined ? MAX_ROWS + 1 : Math.max(0, Math.min(Math.trunc(maxRows), MAX_ROWS + 1));
  const where = shape?.where ? ` WHERE ${shape.where}` : "";
  const orderBy = shape?.orderBy ? ` ORDER BY ${shape.orderBy}` : "";
  const wrappedSql = `SELECT * FROM (\n${cleanSql}\n) AS _lizard_q${where}${orderBy} LIMIT ${limit}`;
  return { cleanSql, wrappedSql };
}
