import { MysqlQueryCompiler, PostgresQueryCompiler, sql, type RawBuilder } from "kysely";
import type { QueryDialect } from "@/lib/types";
import { toArray } from "@/lib/utils";

const POSTGRES = new PostgresQueryCompiler();
const MYSQL = new MysqlQueryCompiler();

function compile(fragment: RawBuilder<unknown>, dialect: QueryDialect): string {
  return (dialect === "mysql" ? MYSQL : POSTGRES).compileQuery(fragment.toOperationNode(), { queryId: "" }).sql;
}

export function quote(text: string, dialect: QueryDialect): string;
export function quote(text: unknown, dialect: QueryDialect): string | number;
export function quote(text: unknown, dialect: QueryDialect): string | number {
  if (typeof text === "number") return text;
  if (dialect === "mongo") return Array.isArray(text) ? text.map((item) => JSON.stringify(item)).join(", ") : JSON.stringify(text);
  return compile(sql.join(toArray(text).map((value) => sql.lit(value))), dialect);
}

/**
 * Escapes every regular-expression metacharacter (`. * + ? ^ $ { } ( ) | [ ] \`)
 * so the text matches itself literally in a JavaScript, MongoDB or SQL regex.
 */
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function ident(name: string, dialect: QueryDialect): string {
  if (dialect === "mongo") return JSON.stringify(name);
  return compile(sql.id(name), dialect);
}
