import type { DbEngine, QueryTarget, SqlDialect } from "@/lib/types";
import { hasSqlDialect, requiresFederation } from "@/lib/types";

export class DialectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DialectError";
  }
}

export function targetForEngines(engines: DbEngine[]): QueryTarget {
  return requiresFederation(engines) ? "federated" : "single";
}

export interface ResolvedQueryTarget {
  target: QueryTarget;
  dialect: SqlDialect;
}

export function resolveQueryTarget(
  connectionNames: string[],
  byName: ReadonlyMap<string, { engine: DbEngine }>,
): ResolvedQueryTarget {
  const engines = connectionNames.map((n) => byName.get(n)?.engine).filter((e): e is DbEngine => !!e);
  const target = targetForEngines(engines);
  if (target === "federated") return { target, dialect: "duckdb" };
  const [engine] = engines;
  return { target, dialect: engine && hasSqlDialect(engine) ? engine : "postgres" };
}

export function dialectForEngines(target: QueryTarget, engines: DbEngine[]): SqlDialect {
  if (target === "federated") return "duckdb";
  if (engines.length !== 1) {
    throw new DialectError("Single-target queries must name exactly one connection");
  }
  const [engine] = engines;
  if (!engine || !hasSqlDialect(engine)) {
    throw new DialectError(`${engine} has no SQL dialect of its own — it must be queried with target="federated"`);
  }
  return engine;
}
