import type { DBEngine, QueryTarget, SqlDialect } from "@/lib/types";
import { hasSQLDialect, requiresFederation } from "@/lib/types";

export class DialectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DialectError";
  }
}

export function targetForEngines(engines: DBEngine[]): QueryTarget {
  return requiresFederation(engines) ? "federated" : "single";
}

export interface ResolvedQueryTarget {
  target: QueryTarget;
  dialect: SqlDialect;
}

export function resolveQueryTarget(connectionNames: string[], byName: ReadonlyMap<string, { engine: DBEngine }>): ResolvedQueryTarget {
  const engines = connectionNames.map((n) => byName.get(n)?.engine).filter((e): e is DBEngine => !!e);
  const target = targetForEngines(engines);
  if (target === "federated") return { target, dialect: "duckdb" };
  const [engine] = engines;
  return { target, dialect: engine && hasSQLDialect(engine) ? engine : "postgres" };
}

export function dialectForEngines(target: QueryTarget, engines: DBEngine[]): SqlDialect {
  if (target === "federated") return "duckdb";
  if (engines.length !== 1) {
    throw new DialectError("Single-target queries must name exactly one connection");
  }
  const [engine] = engines;
  if (!engine || !hasSQLDialect(engine)) {
    throw new DialectError(`${engine} has no SQL dialect of its own — it must be queried with target="federated"`);
  }
  return engine;
}
