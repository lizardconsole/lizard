export type DbEngine = "postgres" | "mysql" | "mongo" | "duckdb";

export type NetworkEngine = Exclude<DbEngine, "duckdb">;

export const DB_ENGINES: DbEngine[] = ["postgres", "mysql", "mongo", "duckdb"];

export const NETWORK_ENGINES: NetworkEngine[] = ["postgres", "mysql", "mongo"];

export function supportsSchemas(engine: DbEngine): boolean {
  return engine === "postgres";
}

export function hasSqlDialect(engine: DbEngine): engine is "postgres" | "mysql" {
  return engine === "postgres" || engine === "mysql";
}

export function requiresFederation(engines: DbEngine[]): boolean {
  return engines.length > 1 || engines.some((e) => !hasSqlDialect(e));
}

export const DEFAULT_PORTS: Record<DbEngine, number> = {
  postgres: 5432,
  mysql: 3306,
  mongo: 27017,
  duckdb: 0,
};

export interface ConnectionConfig {
  id: string;
  name: string;
  label: string;
  engine: DbEngine;
  host: string;
  port: number;
  database: string;
  readUser: string;
  readPassword: string;
  writeUser: string | null;
  writePassword: string | null;
  ssl: boolean;
  allowedSchemas: string[] | null;
  options: string | null;
  disabled: boolean;
  readOnly: boolean;
  tags: string[];
  description: string | null;
  createdAt: string;
}

export type ConnectionInput = Omit<ConnectionConfig, "id" | "createdAt" | "disabled" | "readOnly" | "tags" | "description" | "label"> & {
  disabled?: boolean;
  readOnly?: boolean;
  tags?: string[];
  description?: string | null;
  label?: string | null;
};
