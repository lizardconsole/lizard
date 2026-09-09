// Target database engine. Postgres is the original; MySQL is a relational
// sibling (Phase 9B); Mongo is a document store (Phase 9D). The `schema`
// level is always present internally — non-Postgres engines report a synthetic
// schema (MySQL: the database name; Mongo: "default").
export type DbEngine = "postgres" | "mysql" | "mongo";

export const DB_ENGINES: DbEngine[] = ["postgres", "mysql", "mongo"];

// Only Postgres exposes a real, independently-named schema namespace; MySQL
// reports the database name and Mongo "default" as a single synthetic
// schema. Mirrors Dialect.supportsSchemas (app/api/database/driver.ts) —
// that one lives server-side per SQL dialect, this is the same fact as a
// plain function of DbEngine so client code can use it without pulling in
// driver/dialect implementations.
export function supportsSchemas(engine: DbEngine): boolean {
  return engine === "postgres";
}

export function hasSqlDialect(engine: DbEngine): engine is Exclude<DbEngine, "mongo"> {
  return engine !== "mongo";
}

export function requiresFederation(engines: DbEngine[]): boolean {
  return engines.length > 1 || engines.some((e) => !hasSqlDialect(e));
}

// Default TCP port per engine, used when a connection omits one.
export const DEFAULT_PORTS: Record<DbEngine, number> = {
  postgres: 5432,
  mysql: 3306,
  mongo: 27017,
};

export interface ConnectionConfig {
  id: string;
  name: string; // unique slug-ish label, used as the federation alias
  label: string; // free-form display name; resolved to `name` at read time when unset
  engine: DbEngine;
  host: string;
  port: number;
  database: string;
  readUser: string;
  readPassword: string;
  writeUser: string | null;
  writePassword: string | null;
  ssl: boolean;
  allowedSchemas: string[] | null; // null = all non-system schemas
  // Extra driver connection options as a URL query string (no leading "?"),
  // e.g. "authSource=admin&replicaSet=rs0&readPreference=secondary". Preserved
  // from a pasted URI and re-applied when building the driver connection string.
  // Consumed by the MongoDB driver (where authSource/directConnection matter);
  // ignored by the relational engines. null = none.
  options: string | null;
  // Taken offline by an admin — hidden from Browse/the catalog and rejected by
  // the query layer, but kept (and its customizations) for later re-enabling.
  disabled: boolean;
  readOnly: boolean;
  // Freeform labels for grouping — a fleet is a flat list of hundreds of
  // microservice databases with nothing but engine and name to go on, so tags
  // are what make "everything billing owns" a filter rather than a memory
  // exercise. Same model as SavedQuery.tags. Empty array = untagged.
  tags: string[];
  description: string | null;
  createdAt: string;
}

// disabled/readOnly default to false (the DB columns have DEFAULT 0) so callers
// that create standard connections don't need to know about the flags.
export type ConnectionInput = Omit<
  ConnectionConfig,
  "id" | "createdAt" | "disabled" | "readOnly" | "tags" | "description" | "label"
> & {
  disabled?: boolean;
  readOnly?: boolean;
  // Optional on input so a partial update that omits them leaves them alone —
  // same reasoning as `disabled`.
  tags?: string[];
  description?: string | null;
  label?: string | null;
};
