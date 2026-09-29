import { sql, type ColumnDefinitionBuilder } from "kysely";
import { DIALECT } from "@/lib/metadata/db";

export const now =
  DIALECT === "postgres" ? sql`(to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))` : sql`(datetime('now'))`;

export const createdAt = (col: ColumnDefinitionBuilder) => col.notNull().defaultTo(now);

export const serialKey = (col: ColumnDefinitionBuilder) =>
  DIALECT === "postgres" ? col.generatedByDefaultAsIdentity().primaryKey() : col.primaryKey().autoIncrement();

export const bigSerialType = DIALECT === "postgres" ? "bigint" : "integer";

export const flag = (fallback: 0 | 1) => (col: ColumnDefinitionBuilder) => col.notNull().defaultTo(fallback);
