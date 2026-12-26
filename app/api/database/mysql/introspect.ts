import type { ConnectionCatalog, ConnectionConfig, ColumnInfo, ForeignKeyInfo, IndexInfo, TableInfo } from "@/lib/types";
import { NUL } from "@/lib/utils";
import { ROW_ESTIMATE_UNKNOWN } from "@/lib/row-estimate";
import { leadingIndexColumns } from "@/lib/introspect/heuristics";
import { getMysqlPool } from "./pool";

type Row = Record<string, unknown>;

export async function introspectMysql(conn: ConnectionConfig): Promise<ConnectionCatalog> {
  const pool = getMysqlPool(conn, "read");
  const db = conn.database;

  const [tablesRes] = await pool.query(
    `SELECT table_name AS name,
            CASE table_type WHEN 'VIEW' THEN 'view' ELSE 'table' END AS kind,
            COALESCE(table_rows, -1) AS row_estimate,
            CASE table_type WHEN 'VIEW' THEN NULL ELSE data_length + index_length END AS size_bytes,
            NULLIF(table_comment, '') AS comment
     FROM information_schema.tables
     WHERE table_schema = ?
     ORDER BY table_name`,
    [db],
  );

  const [columnsRes] = await pool.query(
    `SELECT table_name AS table_name, column_name AS column_name,
            ordinal_position AS ordinal_position, is_nullable AS is_nullable,
            column_default AS column_default, data_type AS data_type,
            column_type AS column_type, extra AS extra,
            NULLIF(column_comment, '') AS column_comment,
            character_maximum_length AS character_maximum_length,
            numeric_precision AS numeric_precision, numeric_scale AS numeric_scale
     FROM information_schema.columns
     WHERE table_schema = ?
     ORDER BY table_name, ordinal_position`,
    [db],
  );

  const [consRes] = await pool.query(
    `SELECT tc.constraint_type AS constraint_type, tc.constraint_name AS constraint_name,
            kcu.table_name AS table_name, kcu.column_name AS column_name,
            kcu.ordinal_position AS ordinal_position,
            kcu.referenced_table_schema AS referenced_table_schema,
            kcu.referenced_table_name AS referenced_table_name,
            kcu.referenced_column_name AS referenced_column_name
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu
       ON tc.constraint_schema = kcu.constraint_schema
      AND tc.constraint_name = kcu.constraint_name
      AND tc.table_name = kcu.table_name
     WHERE tc.table_schema = ?
     ORDER BY kcu.table_name, tc.constraint_name, kcu.ordinal_position`,
    [db],
  );

  const [indexRes] = await pool.query(
    `SELECT table_name AS table_name, index_name AS index_name, column_name AS column_name,
            seq_in_index AS seq_in_index, non_unique AS non_unique, index_type AS index_type
     FROM information_schema.statistics
     WHERE table_schema = ?
     ORDER BY table_name, index_name, seq_in_index`,
    [db],
  );

  const tableMap = new Map<string, TableInfo>();
  for (const t of tablesRes as Row[]) {
    tableMap.set(t.name as string, {
      name: t.name as string,
      kind: t.kind === "view" ? "view" : "table",
      comment: (t.comment as string) ?? null,
      rowEstimate: Number(t.row_estimate ?? ROW_ESTIMATE_UNKNOWN),
      sizeBytes: t.size_bytes == null ? undefined : Number(t.size_bytes),
      columns: [],
      primaryKey: [],
      foreignKeys: [],
      uniqueConstraints: [],
      checkConstraints: [],
      indexedColumns: [],
      indexes: [],
    });
  }

  for (const c of columnsRes as Row[]) {
    const table = tableMap.get(c.table_name as string);
    if (!table) continue;
    const columnType = (c.column_type as string) ?? "";
    const dataType = (c.data_type as string) ?? "";
    const extra = ((c.extra as string) ?? "").toLowerCase();
    const col: ColumnInfo = {
      name: c.column_name as string,
      dataType: columnType || dataType,
      udtName: normalizeUdt(dataType, columnType, c.column_name as string),
      nullable: c.is_nullable === "YES",
      default: (c.column_default as string) ?? null,
      isGenerated: extra.includes("generated") || extra.includes("auto_increment"),
      ordinal: Number(c.ordinal_position),
      comment: (c.column_comment as string) ?? null,
      enumValues: parseEnumValues(dataType, columnType),
      enumSchema: null,
      arrayElementEnumSchema: null,
      maxLength: c.character_maximum_length == null ? null : Number(c.character_maximum_length),
      numeric:
        c.numeric_precision == null
          ? null
          : {
              precision: Number(c.numeric_precision),
              scale: c.numeric_scale == null ? null : Number(c.numeric_scale),
              unsigned: /unsigned/i.test(columnType),
            },
    };
    table.columns.push(col);
  }

  interface Acc {
    type: string;
    table: string;
    cols: string[];
    refSchema: string | null;
    refTable: string | null;
    refCols: string[];
  }
  const consMap = new Map<string, Acc>();
  for (const r of consRes as Row[]) {
    const tableName = r.table_name as string;
    const name = r.constraint_name as string;
    const key = `${tableName}${NUL}${name}`;
    let acc = consMap.get(key);
    if (!acc) {
      acc = {
        type: r.constraint_type as string,
        table: tableName,
        cols: [],
        refSchema: (r.referenced_table_schema as string) ?? null,
        refTable: (r.referenced_table_name as string) ?? null,
        refCols: [],
      };
      consMap.set(key, acc);
    }
    acc.cols.push(r.column_name as string);
    if (r.referenced_column_name) acc.refCols.push(r.referenced_column_name as string);
  }

  for (const acc of consMap.values()) {
    const table = tableMap.get(acc.table);
    if (!table) continue;
    if (acc.type === "PRIMARY KEY") {
      table.primaryKey = acc.cols;
    } else if (acc.type === "UNIQUE") {
      table.uniqueConstraints.push(acc.cols);
    } else if (acc.type === "FOREIGN KEY" && acc.refTable && (!acc.refSchema || acc.refSchema === db)) {
      const fk: ForeignKeyInfo = {
        constraintName: acc.table,
        columns: acc.cols,
        referencedSchema: null,
        referencedTable: acc.refTable,
        referencedColumns: acc.refCols,
      };
      table.foreignKeys.push(fk);
    }
  }

  const idxAcc = new Map<string, IndexInfo>();
  for (const r of indexRes as Row[]) {
    const tableName = r.table_name as string;
    const table = tableMap.get(tableName);
    if (!table) continue;
    const indexName = r.index_name as string;
    const key = `${tableName}${NUL}${indexName}`;
    let idx = idxAcc.get(key);
    if (!idx) {
      idx = {
        name: indexName,
        columns: [],
        unique: Number(r.non_unique) === 0,
        primary: indexName === "PRIMARY",
        method: ((r.index_type as string) ?? "").toLowerCase(),
        partial: false,
      };
      idxAcc.set(key, idx);
      table.indexes.push(idx);
    }
    idx.columns.push(r.column_name as string);
  }
  for (const table of tableMap.values()) {
    table.indexedColumns = leadingIndexColumns(table.indexes);
  }

  const tables = [...tableMap.values()];
  return {
    connectionId: conn.id,
    connectionName: conn.name,
    engine: conn.engine,
    database: db,
    schemas: [{ name: null, tables }],
    fetchedAt: new Date().toISOString(),
  };
}

function normalizeUdt(dataType: string, columnType: string, columnName: string): string {
  const t = dataType.toLowerCase();
  if (t === "tinyint" && (/^tinyint\(1\)/i.test(columnType) || /^is_/i.test(columnName))) {
    return "bool";
  }
  switch (t) {
    case "tinyint":
      return "int2";
    case "smallint":
      return "int2";
    case "mediumint":
    case "int":
    case "integer":
      return "int4";
    case "bigint":
      return "int8";
    case "decimal":
    case "numeric":
      return "numeric";
    case "float":
      return "float4";
    case "double":
    case "real":
      return "float8";
    case "datetime":
    case "timestamp":
      return "timestamp";
    case "date":
      return "date";
    case "char":
    case "varchar":
      return "varchar";
    case "tinytext":
    case "text":
    case "mediumtext":
    case "longtext":
      return "text";
    case "json":
      return "json";
    case "enum":
      return "enum";
    case "binary":
    case "varbinary":
    case "blob":
    case "tinyblob":
    case "mediumblob":
    case "longblob":
      return "bytea";
    default:
      return t;
  }
}

function parseEnumValues(dataType: string, columnType: string): string[] | null {
  if (dataType.toLowerCase() !== "enum") return null;
  const inner = columnType.match(/^enum\((.*)\)$/i);
  if (!inner) return null;
  const values = [...(inner[1] ?? "").matchAll(/'((?:[^']|'')*)'/g)].map((m) => (m[1] ?? "").replace(/''/g, "'"));
  return values.length > 0 ? values : null;
}
