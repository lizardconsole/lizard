import type { SqlDialect } from "@/lib/types";
import { MAX_RESULT_ROWS } from "@/config";

export const MAX_ROWS = MAX_RESULT_ROWS;

export class GuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GuardError";
  }
}

export interface GuardedSql {
  cleanSql: string;
  wrappedSql: string;
}

export interface GuardSqlOptions {
  maxRows?: number;
}

export function guardSql(sql: string, _dialect: SqlDialect, { maxRows }: GuardSqlOptions = {}): GuardedSql {
  const cleanSql = sql
    .trim()
    .replace(/;+\s*$/g, "")
    .trim();
  if (!cleanSql) throw new GuardError("Empty SQL");
  const limit = maxRows === undefined ? MAX_ROWS + 1 : Math.max(0, Math.min(Math.trunc(maxRows), MAX_ROWS + 1));
  const wrappedSql = `SELECT * FROM (\n${cleanSql}\n) AS _lizard_q LIMIT ${limit}`;
  return { cleanSql, wrappedSql };
}
