import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DuckDBConnection } from "@duckdb/node-api";
import { strFromU8, unzipSync } from "fflate";
import type { ConnectionConfig } from "@/lib/types";
import { connectionFileExtension, type ConnectionFileExtension } from "@/lib/connection-files";
import { listColumnOverridesForConnection } from "@/lib/metadata/store";
import { storageDisk } from "@/lib/storage";
import { quoteIdentifier, quoteLiteral } from "@/lib/utils";
import { v7 } from "@/lib/uuid";
import { widgetCast } from "./widget-casts";

interface LocalFileSource {
  path: string;
  cleanup(): Promise<void>;
}

interface FileTable {
  name: string;
  source: string;
}

export type FileColumnWidgets = Map<string, Map<string, string>>;

const EXTENSIONS: Partial<Record<ConnectionFileExtension, string>> = {
  xlsx: "excel",
  avro: "avro",
};

const WORKBOOK_ENTRY = "xl/workbook.xml";
const SHEET_NAME = /<(?:\w+:)?sheet\b[^>]*\bname="([^"]*)"/g;

function decodeXml(value: string): string {
  return value.replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

function fileExtension(conn: ConnectionConfig): ConnectionFileExtension {
  const extension = connectionFileExtension(conn.host);
  if (!extension) throw new Error(`Unsupported file type for connection "${conn.name}"`);
  return extension;
}

async function localSource(conn: ConnectionConfig, extension: ConnectionFileExtension): Promise<LocalFileSource> {
  const file = await storageDisk().get(conn.host);
  if (!file) throw new Error(`File for connection "${conn.name}" is missing from storage`);
  if (file.href.startsWith("file://")) {
    return { path: fileURLToPath(file.href), async cleanup() {} };
  }
  const target = path.join(tmpdir(), `lizard-${v7()}.${extension}`);
  await writeFile(target, new Uint8Array(await file.arrayBuffer()));
  return {
    path: target,
    async cleanup() {
      await rm(target, { force: true });
    },
  };
}

async function workbookSheets(filePath: string): Promise<string[]> {
  const entries = unzipSync(new Uint8Array(await readFile(filePath)), { filter: (entry) => entry.name === WORKBOOK_ENTRY });
  const workbook = entries[WORKBOOK_ENTRY];
  if (!workbook) throw new Error("Not a valid .xlsx workbook");
  return [...strFromU8(workbook).matchAll(SHEET_NAME)].map((match) => decodeXml(match[1]!));
}

async function fileTables(conn: ConnectionConfig, extension: ConnectionFileExtension, filePath: string): Promise<FileTable[]> {
  const file = quoteLiteral(filePath);
  switch (extension) {
    case "xlsx": {
      const sheets = await workbookSheets(filePath);
      return sheets.map((sheet) => ({ name: sheet, source: `read_xlsx(${file}, sheet=${quoteLiteral(sheet)}, all_varchar=true)` }));
    }
    case "csv":
      return [{ name: conn.name, source: `read_csv(${file})` }];
    case "tsv":
      return [{ name: conn.name, source: `read_csv(${file}, delim='\\t')` }];
    case "json":
      return [{ name: conn.name, source: `read_json_auto(${file})` }];
    case "jsonl":
    case "ndjson":
      return [{ name: conn.name, source: `read_json_auto(${file}, format='newline_delimited')` }];
    case "parquet":
      return [{ name: conn.name, source: `read_parquet(${file})` }];
    case "avro":
      return [{ name: conn.name, source: `read_avro(${file})` }];
  }
}

export async function fileColumnWidgets(conn: ConnectionConfig): Promise<FileColumnWidgets> {
  const widgets: FileColumnWidgets = new Map();
  if (fileExtension(conn) !== "xlsx") return widgets;
  for (const override of await listColumnOverridesForConnection(conn.id)) {
    if (override.schema !== conn.database || override.extra.virtual) continue;
    if (!override.widget || !widgetCast(override.widget)) continue;
    const columns = widgets.get(override.table) ?? new Map<string, string>();
    columns.set(override.column, override.widget);
    widgets.set(override.table, columns);
  }
  return widgets;
}

export function widgetSignature(widgets: FileColumnWidgets): string {
  const entries = [...widgets].flatMap(([table, columns]) =>
    [...columns].map(([column, widget]) => [table, column, widget].join("\u0000")),
  );
  return entries.toSorted().join("\n");
}

async function applyWidgetCasts(session: DuckDBConnection, table: string, columns: Map<string, string> | undefined): Promise<void> {
  for (const [column, widget] of columns ?? []) {
    const cast = widgetCast(widget);
    if (!cast) continue;
    const col = quoteIdentifier(column);
    try {
      await session.run(`ALTER TABLE ${table} ALTER COLUMN ${col} SET DATA TYPE ${cast.type} USING ${cast.expr(col)}`);
    } catch {}
  }
}

export async function loadFileExtensions(session: DuckDBConnection, connections: ConnectionConfig[]): Promise<void> {
  const needed = new Set(connections.map((conn) => EXTENSIONS[fileExtension(conn)]).filter((e): e is string => !!e));
  for (const extension of needed) await session.run(`INSTALL ${extension}; LOAD ${extension};`);
}

export async function attachFileConnection(session: DuckDBConnection, conn: ConnectionConfig, widgets: FileColumnWidgets): Promise<void> {
  const extension = fileExtension(conn);
  const catalog = quoteIdentifier(conn.name);
  const schema = `${catalog}.${quoteIdentifier(conn.database)}`;
  const source = await localSource(conn, extension);
  try {
    const tables = await fileTables(conn, extension, source.path);
    await session.run(`ATTACH ':memory:' AS ${catalog}`);
    await session.run(`CREATE SCHEMA ${schema}`);
    let loaded = 0;
    let firstError: unknown = null;
    for (const table of tables) {
      try {
        const target = `${schema}.${quoteIdentifier(table.name)}`;
        await session.run(`CREATE TABLE ${target} AS SELECT * FROM ${table.source}`);
        await applyWidgetCasts(session, target, widgets.get(table.name));
        loaded++;
      } catch (e) {
        firstError ??= e;
      }
    }
    if (loaded === 0 && firstError) throw firstError;
  } finally {
    await source.cleanup();
  }
}
