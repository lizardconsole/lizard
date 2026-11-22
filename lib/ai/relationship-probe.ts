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
  return dialect.supportsSchemas ? `${dialect.quoteIdent(schema)}.${dialect.quoteIdent(table)}` : dialect.quoteIdent(table);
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

interface MongoPair {
  from: string;
  to: string;
}

function mongoPath(path: string): string | null {
  if (path.includes("<")) return null;
  return path.replaceAll("[]", "");
}

function mongoPairs(target: ProbeTarget): MongoPair[] | null {
  const pairs: MongoPair[] = [];
  for (const pair of target.pairs) {
    const from = mongoPath(pair.from);
    const to = mongoPath(pair.to);
    if (!from || !to) return null;
    pairs.push({ from, to });
  }
  return pairs.length > 0 ? pairs : null;
}

function mongoLookup(target: ProbeTarget, pairs: MongoPair[]): Record<string, unknown> {
  const [only] = pairs;
  if (pairs.length === 1 && only) {
    return { from: target.toTable, localField: only.from, foreignField: only.to, as: "matches" };
  }
  return {
    from: target.toTable,
    let: Object.fromEntries(pairs.map((p, i) => [`c${i}`, `$${p.from}`])),
    pipeline: [
      { $match: { $expr: { $and: pairs.map((p, i) => ({ $eq: [`$${p.to}`, `$$c${i}`] })) } } },
      { $limit: 1 },
      { $project: { _id: 1 } },
    ],
    as: "matches",
  };
}

export function mongoProbePipeline(target: ProbeTarget, sampleRows: number): Record<string, unknown>[] | null {
  const pairs = mongoPairs(target);
  if (!pairs) return null;
  const present = pairs.map((p) => ({ [p.from]: { $exists: true, $ne: null } }));
  return [
    { $match: present.length === 1 ? present[0] : { $and: present } },
    { $limit: Math.trunc(sampleRows) },
    { $project: Object.fromEntries(pairs.map((p) => [p.from, 1])) },
    { $lookup: mongoLookup(target, pairs) },
    {
      $group: {
        _id: null,
        sampled: { $sum: 1 },
        matched: { $sum: { $cond: [{ $gt: [{ $size: "$matches" }, 0] }, 1, 0] } },
      },
    },
  ];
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
