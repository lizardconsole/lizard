import { singleSchemaName, type DbEngine } from "@/lib/types";
import { EngineNotSupportedError, type Dialect, type Driver } from "@/app/api/database/driver";
import { postgresDialect } from "@/app/api/database/postgres/dialect";
import { mysqlDialect } from "@/app/api/database/mysql/dialect";
import { introspectMongo } from "@/app/api/database/mongo/introspect";
import { duckdbDialect } from "@/app/api/database/duckdb/dialect";
import { NEVER_ABORTED } from "@/lib/timeout";

const DIALECTS: Partial<Record<DbEngine, Dialect>> = {
  postgres: postgresDialect,
  mysql: mysqlDialect,
  duckdb: duckdbDialect,
};

const DRIVERS: Partial<Record<DbEngine, Driver>> = {
  postgres: {
    engine: "postgres",
    dialect: postgresDialect,
    introspect: async (conn) => {
      const { getConnectionCatalog } = await import("@/lib/introspect/catalog");
      return getConnectionCatalog(conn, true);
    },
    defaultSchema: () => "public",
  },
  mysql: {
    engine: "mysql",
    dialect: mysqlDialect,
    introspect: async (conn) => {
      const { introspectMysql } = await import("@/app/api/database/mysql/introspect");
      return introspectMysql(conn);
    },
    defaultSchema: singleSchemaName,
  },
  mongo: {
    engine: "mongo",
    dialect: null,
    introspect: (conn) => {
      return introspectMongo(conn);
    },
    defaultSchema: singleSchemaName,
  },
  duckdb: {
    engine: "duckdb",
    dialect: duckdbDialect,
    introspect: async (conn) => {
      const { introspectFile } = await import("@/app/api/database/duckdb/introspect");
      return introspectFile(conn, { signal: NEVER_ABORTED });
    },
    defaultSchema: singleSchemaName,
  },
};

export function getDialect(engine: DbEngine): Dialect {
  const d = DIALECTS[engine];
  if (!d) throw new EngineNotSupportedError(engine, "SQL dialect");
  return d;
}

export function getDriver(engine: DbEngine): Driver {
  const d = DRIVERS[engine];
  if (!d) throw new EngineNotSupportedError(engine, "driver");
  return d;
}
