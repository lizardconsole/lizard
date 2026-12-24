export type DBEngine = "postgres" | "mysql" | "mongo" | "duckdb";

export type NetworkEngine = Exclude<DBEngine, "duckdb">;

export const DB_ENGINES: DBEngine[] = ["postgres", "mysql", "mongo", "duckdb"];

export const NETWORK_ENGINES: NetworkEngine[] = ["postgres", "mysql", "mongo"];

export const FILE_CONNECTION_SCHEMA = "main";

export const POSTGRES_DEFAULT_SCHEMA = "public";

export interface SchemaOwner {
  engine: DBEngine;
  database: string;
}

export function sqlSchema({ engine, database }: SchemaOwner, schema: string | null): string {
  if (schema) return schema;
  if (engine === "postgres") return POSTGRES_DEFAULT_SCHEMA;
  if (engine === "duckdb") return FILE_CONNECTION_SCHEMA;
  return database;
}

export function hasSQLDialect(engine: DBEngine): engine is Exclude<DBEngine, "mongo"> {
  return engine !== "mongo";
}

export function requiresFederation(engines: DBEngine[]): boolean {
  return engines.length > 1 || engines.some((e) => !hasSQLDialect(e));
}

export const DEFAULT_PORTS: Record<DBEngine, number> = {
  postgres: 5432,
  mysql: 3306,
  mongo: 27017,
  duckdb: 0,
};

export interface ConnectionConfig {
  id: string;
  name: string;
  label: string;
  engine: DBEngine;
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

export interface GrantingTeam {
  id: string;
  name: string;
  label: string;
}

export interface ConnectionTeam {
  id: string;
  label: string;
  access: "read" | "write";
}
