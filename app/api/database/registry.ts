import type { DBEngine } from "@/lib/types";
import { EngineNotSupportedError, type Dialect, type Driver } from "@/app/api/database/driver";
import { postgresDialect } from "@/app/api/database/postgres/dialect";
import { mysqlDialect } from "@/app/api/database/mysql/dialect";
import { duckdbDialect } from "@/app/api/database/duckdb/dialect";

const DIALECTS: Partial<Record<DBEngine, Dialect>> = {
  postgres: postgresDialect,
  mysql: mysqlDialect,
  duckdb: duckdbDialect,
};

const DRIVERS: Partial<Record<DBEngine, Driver>> = {
  postgres: { engine: "postgres", dialect: postgresDialect },
  mysql: { engine: "mysql", dialect: mysqlDialect },
  mongo: { engine: "mongo", dialect: null },
  duckdb: { engine: "duckdb", dialect: duckdbDialect },
};

export function getDialect(engine: DBEngine): Dialect {
  const d = DIALECTS[engine];
  if (!d) throw new EngineNotSupportedError(engine, "SQL dialect");
  return d;
}

export function getDriver(engine: DBEngine): Driver {
  const d = DRIVERS[engine];
  if (!d) throw new EngineNotSupportedError(engine, "driver");
  return d;
}
