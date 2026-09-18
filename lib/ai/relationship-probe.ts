import type { Dialect } from "@/app/api/database/driver";
import type { RelationshipPair, RelationshipSample } from "@/lib/types";

export interface ProbeTarget {
  fromSchema: string;
  fromTable: string;
  toSchema: string;
  toTable: string;
  pairs: RelationshipPair[];
}

export interface ProbeSql {
  sql: string;
  params: unknown[];
}

function qualify(dialect: Dialect, schema: string, table: string): string {
  return dialect.supportsSchemas
    ? `${dialect.quoteIdent(schema)}.${dialect.quoteIdent(table)}`
    : dialect.quoteIdent(table);
}

export function probeSql(dialect: Dialect, target: ProbeTarget, sampleRows: number): ProbeSql {
  const source = qualify(dialect, target.fromSchema, target.fromTable);
  const destination = qualify(dialect, target.toSchema, target.toTable);

  const alias = (i: number) => dialect.quoteIdent(`c${i}`);
  const projection = target.pairs.map((p, i) => `${dialect.quoteIdent(p.from)} AS ${alias(i)}`).join(", ");
  const notNull = target.pairs.map((p) => `${dialect.quoteIdent(p.from)} IS NOT NULL`).join(" AND ");
  const on = target.pairs.map((p, i) => `t.${dialect.quoteIdent(p.to)} = s.${alias(i)}`).join(" AND ");

  const sql = `SELECT count(*) AS sampled,
       sum(CASE WHEN EXISTS (SELECT 1 FROM ${destination} t WHERE ${on}) THEN 1 ELSE 0 END) AS matched
  FROM (SELECT ${projection} FROM ${source} WHERE ${notNull} LIMIT ${Math.trunc(sampleRows)}) s`;

  return { sql, params: [] };
}

export function readSample(row: Record<string, unknown> | undefined): RelationshipSample {
  const sampled = Number(row?.sampled ?? 0);
  const matched = Number(row?.matched ?? 0);
  return {
    sampled: Number.isFinite(sampled) ? sampled : 0,
    matched: Number.isFinite(matched) ? matched : 0,
  };
}

export function matchRatio({ sampled, matched }: RelationshipSample): number {
  return sampled === 0 ? 0 : matched / sampled;
}
