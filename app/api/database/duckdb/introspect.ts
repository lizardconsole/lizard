import {
  FILE_CONNECTION_SCHEMA,
  type AbortOptions,
  type ColumnInfo,
  type ConnectionCatalog,
  type ConnectionConfig,
  type SchemaCatalog,
  type SchemaTable,
} from "@/lib/types";
import { FEDERATED_QUERY_TIMEOUT } from "@/config";
import { deadlineSignal } from "@/lib/timeout";
import { interruptOnAbort } from "@/lib/federation/duckdb-runtime";
import { ROW_ESTIMATE_UNKNOWN } from "@/lib/row-estimate";
import { acquireFileInstance } from "./pool";

interface TableKeyRow {
  table_schema: string;
  table_name: string;
}

interface ColumnRow {
  table_schema: string;
  table_name: string;
  column_name: string;
  data_type: string;
  is_nullable: string;
  ordinal_position: number;
  numeric_precision: number | null;
  numeric_scale: number | null;
}

interface TableRow {
  table_schema: string;
  table_name: string;
  table_type: string;
  estimated_size: string | number | null;
}

interface ConstraintRow {
  table_schema: string;
  table_name: string;
  constraint_type: string;
  constraint_name: string;
  constraint_column_names: string[];
  referenced_table: string | null;
  referenced_column_names: string[];
}

const UDT_BY_TYPE: Record<string, string> = {
  BOOLEAN: "bool",
  TINYINT: "int2",
  SMALLINT: "int2",
  UTINYINT: "int2",
  INTEGER: "int4",
  USMALLINT: "int4",
  BIGINT: "int8",
  UINTEGER: "int8",
  UBIGINT: "int8",
  HUGEINT: "int8",
  UHUGEINT: "int8",
  FLOAT: "float4",
  DOUBLE: "float8",
  VARCHAR: "text",
  DATE: "date",
  TIME: "time",
  TIMESTAMP: "timestamp",
  "TIMESTAMP WITH TIME ZONE": "timestamptz",
  TIMESTAMP_S: "timestamp",
  TIMESTAMP_MS: "timestamp",
  TIMESTAMP_NS: "timestamp",
  UUID: "uuid",
  BLOB: "bytea",
  INTERVAL: "interval",
  JSON: "json",
};

function tableKey(row: TableKeyRow): string {
  return `${row.table_schema}.${row.table_name}`;
}

function groupBySchema(tables: SchemaTable[]): SchemaCatalog[] {
  const names = [...new Set(tables.map((t) => t.schema ?? ""))].sort((a, b) =>
    a === FILE_CONNECTION_SCHEMA ? -1 : b === FILE_CONNECTION_SCHEMA ? 1 : a.localeCompare(b),
  );
  return names.map((name) => ({
    name,
    tables: tables.filter((t) => t.schema === name).map(({ schema: _schema, ...table }) => table),
  }));
}

function udtFor(dataType: string): string {
  if (dataType.endsWith("[]")) return `_${udtFor(dataType.slice(0, -2))}`;
  if (dataType.startsWith("DECIMAL")) return "numeric";
  if (dataType.startsWith("STRUCT") || dataType.startsWith("MAP") || dataType.startsWith("UNION")) return "json";
  return UDT_BY_TYPE[dataType] ?? dataType.toLowerCase();
}

function toColumn(row: ColumnRow): ColumnInfo {
  const udtName = udtFor(row.data_type);
  return {
    name: row.column_name,
    dataType: row.data_type,
    udtName,
    nullable: row.is_nullable !== "NO",
    default: null,
    isGenerated: false,
    ordinal: Number(row.ordinal_position),
    comment: null,
    enumValues: null,
    enumSchema: null,
    arrayElementEnumSchema: null,
    maxLength: null,
    numeric:
      udtName === "numeric" && row.numeric_precision != null
        ? { precision: Number(row.numeric_precision), scale: row.numeric_scale == null ? null : Number(row.numeric_scale), unsigned: false }
        : null,
  };
}

export async function introspectFile(conn: ConnectionConfig, opts: AbortOptions): Promise<ConnectionCatalog> {
  using lease = await acquireFileInstance(conn, opts);
  const session = await lease.instance.connect();
  const signal = deadlineSignal(opts.signal, FEDERATED_QUERY_TIMEOUT);
  try {
    using _interrupt = interruptOnAbort(session, signal);
    signal.throwIfAborted();
    const tablesReader = await session.runAndReadAll(
      `SELECT t.table_schema, t.table_name, t.table_type, d.estimated_size
       FROM information_schema.tables t
       LEFT JOIN duckdb_tables() d ON d.database_name = t.table_catalog AND d.schema_name = t.table_schema AND d.table_name = t.table_name
       WHERE t.table_catalog = $1
       ORDER BY t.table_schema, t.table_name`,
      [conn.name],
    );
    const columnsReader = await session.runAndReadAll(
      `SELECT table_schema, table_name, column_name, data_type, is_nullable, ordinal_position, numeric_precision, numeric_scale
       FROM information_schema.columns
       WHERE table_catalog = $1
       ORDER BY table_schema, table_name, ordinal_position`,
      [conn.name],
    );
    const constraintsReader = await session.runAndReadAll(
      `SELECT schema_name AS table_schema, table_name, constraint_type, constraint_name, constraint_column_names, referenced_table, referenced_column_names
       FROM duckdb_constraints()
       WHERE database_name = $1 AND constraint_type IN ('PRIMARY KEY', 'UNIQUE', 'FOREIGN KEY')
       ORDER BY schema_name, table_name, constraint_name`,
      [conn.name],
    );

    const tables = new Map<string, SchemaTable>();
    for (const row of tablesReader.getRowObjectsJson() as unknown as TableRow[]) {
      tables.set(tableKey(row), {
        schema: row.table_schema,
        name: row.table_name,
        kind: row.table_type === "VIEW" ? "view" : "table",
        comment: null,
        rowEstimate: row.estimated_size == null ? ROW_ESTIMATE_UNKNOWN : Number(row.estimated_size),
        columns: [],
        primaryKey: [],
        foreignKeys: [],
        uniqueConstraints: [],
        checkConstraints: [],
        indexedColumns: [],
        indexes: [],
      });
    }
    for (const row of columnsReader.getRowObjectsJson() as unknown as ColumnRow[]) {
      tables.get(tableKey(row))?.columns.push(toColumn(row));
    }
    for (const row of constraintsReader.getRowObjectsJson() as unknown as ConstraintRow[]) {
      const table = tables.get(tableKey(row));
      const columns = row.constraint_column_names;
      if (!table || columns.length === 0) continue;
      if (row.constraint_type === "PRIMARY KEY") {
        table.primaryKey = columns;
      } else if (row.constraint_type === "UNIQUE") {
        table.uniqueConstraints.push(columns);
      } else if (row.referenced_table) {
        table.foreignKeys.push({
          constraintName: row.constraint_name,
          columns,
          referencedSchema: row.table_schema,
          referencedTable: row.referenced_table,
          referencedColumns: row.referenced_column_names,
        });
      }
    }

    return {
      connectionId: conn.id,
      connectionName: conn.name,
      engine: conn.engine,
      database: conn.database,
      schemas: groupBySchema([...tables.values()]),
      fetchedAt: new Date().toISOString(),
    };
  } finally {
    session.disconnectSync();
  }
}
