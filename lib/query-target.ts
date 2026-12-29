import type { DBEngine, PanelDraft, QueryRequest, QueryTarget, SQLDialect } from "@/lib/types";
import { hasSQLDialect, requiresFederation } from "@/lib/types";
import { NUL } from "@/lib/utils";

export type ComparableQuery = Pick<QueryRequest, "sql" | "dialect" | "connections">;

export function isSameQuery(a: ComparableQuery, b: ComparableQuery): boolean {
  return a.sql.trim() === b.sql.trim() && a.dialect === b.dialect && a.connections.join(NUL) === b.connections.join(NUL);
}

export function isSamePanelQuery(a: PanelDraft, b: PanelDraft): boolean {
  if (a.spec.query.target !== b.spec.query.target) return false;
  return isSameQuery({ ...a.spec.query, connections: a.connections }, { ...b.spec.query, connections: b.connections });
}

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
  dialect: SQLDialect;
}

export function resolveQueryTarget(connectionNames: string[], byName: ReadonlyMap<string, { engine: DBEngine }>): ResolvedQueryTarget {
  const engines = connectionNames.map((n) => byName.get(n)?.engine).filter((e): e is DBEngine => !!e);
  const target = targetForEngines(engines);
  if (target === "federated") return { target, dialect: "duckdb" };
  const [engine] = engines;
  return { target, dialect: engine && hasSQLDialect(engine) ? engine : "postgres" };
}

export function dialectForEngines(target: QueryTarget, engines: DBEngine[]): SQLDialect {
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
