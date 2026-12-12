import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { fileURLToPath } from "node:url";
import type { DuckDBConnection } from "@duckdb/node-api";
import { FILE_CONNECTION_SCHEMA, type AbortOptions, type ConnectionConfig } from "@/lib/types";
import { connectionFileExtension, parseFileOptions, type ConnectionFileExtension } from "@/lib/connection-files";
import { openFileRange } from "@/lib/data-storage/range-reader";
import { listColumnOverridesForConnection } from "@/lib/metadata/store";
import { joinRuntimePath } from "@/lib/resolve-path";
import { storageDisk } from "@/lib/storage";
import { NUL, quoteIdentifier, quoteLiteral } from "@/lib/utils";
import { v7 } from "@/lib/uuid";
import { isStorageFile, storageFileSource, type FileSource } from "./storage-source";
import { widgetCast } from "./widget-casts";
import { workbookSheets } from "./workbook";

export interface FileTable {
  name: string;
  source: string;
}

export type FileColumnWidgets = Map<string, Map<string, string>>;

const EXTENSIONS: Partial<Record<ConnectionFileExtension, string>> = {
  xlsx: "excel",
  avro: "avro",
};

function fileExtension(conn: ConnectionConfig): ConnectionFileExtension {
  const extension = connectionFileExtension(conn.host);
  if (!extension) throw new Error(`Unsupported file type for connection "${conn.name}"`);
  return extension;
}

function diskSource(path: string, cleanup: () => Promise<void>): FileSource {
  return {
    path,
    async prepare() {},
    open: () => openFileRange(path),
    [Symbol.asyncDispose]: cleanup,
  };
}

async function uploadSource(conn: ConnectionConfig, extension: ConnectionFileExtension, { signal }: AbortOptions): Promise<FileSource> {
  const file = await storageDisk().get(conn.host);
  if (!file) throw new Error(`File for connection "${conn.name}" is missing from storage`);
  if (file.href.startsWith("file://")) return diskSource(fileURLToPath(file.href), async () => {});
  const target = joinRuntimePath(tmpdir(), `lizard-${v7()}.${extension}`);
  try {
    await pipeline(Readable.fromWeb(file.stream() as NodeReadableStream), createWriteStream(target), { signal });
  } catch (e) {
    await rm(target, { force: true });
    throw e;
  }
  return diskSource(target, () => rm(target, { force: true }));
}

function fileSource(conn: ConnectionConfig, extension: ConnectionFileExtension, opts: AbortOptions): Promise<FileSource> {
  if (isStorageFile(conn)) return storageFileSource(conn, opts);
  return uploadSource(conn, extension, opts);
}

async function sourceSheets(source: FileSource): Promise<string[]> {
  await using reader = await source.open();
  return await workbookSheets(reader);
}

export async function checkStorageFile(conn: ConnectionConfig, opts: AbortOptions): Promise<void> {
  const extension = fileExtension(conn);
  await using source = await storageFileSource(conn, opts);
  if (extension === "xlsx") {
    if ((await sourceSheets(source)).length === 0) throw new Error("The workbook has no sheets");
    return;
  }
  await using _reader = await source.open();
}

export function singleTableName(conn: ConnectionConfig): string {
  const stem = conn.database.replace(/\.[^.]+$/, "");
  return (
    stem
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "data"
  );
}

export async function fileTables(conn: ConnectionConfig, extension: ConnectionFileExtension, source: FileSource): Promise<FileTable[]> {
  const file = quoteLiteral(source.path);
  const name = singleTableName(conn);
  const header = parseFileOptions(conn.options).header;
  switch (extension) {
    case "xlsx": {
      const sheets = await sourceSheets(source);
      return sheets.map((sheet) => ({
        name: sheet,
        source: `read_xlsx(${file}, sheet=${quoteLiteral(sheet)}, header=${header}, all_varchar=true)`,
      }));
    }
    case "csv":
      return [{ name, source: `read_csv(${file}, header=${header})` }];
    case "tsv":
      return [{ name, source: `read_csv(${file}, delim='\\t', header=${header})` }];
    case "json":
      return [{ name, source: `read_json_auto(${file})` }];
    case "jsonl":
    case "ndjson":
      return [{ name, source: `read_json_auto(${file}, format='newline_delimited')` }];
    case "parquet":
      return [{ name, source: `read_parquet(${file})` }];
    case "avro":
      return [{ name, source: `read_avro(${file})` }];
  }
}

export async function fileColumnWidgets(conn: ConnectionConfig): Promise<FileColumnWidgets> {
  const widgets: FileColumnWidgets = new Map();
  if (connectionFileExtension(conn.host) !== "xlsx") return widgets;
  for (const override of await listColumnOverridesForConnection(conn.id)) {
    if (override.schema !== FILE_CONNECTION_SCHEMA || override.extra.virtual) continue;
    if (!override.widget || !widgetCast(override.widget)) continue;
    const columns = widgets.get(override.table) ?? new Map<string, string>();
    columns.set(override.column, override.widget);
    widgets.set(override.table, columns);
  }
  return widgets;
}

export function widgetSignature(widgets: FileColumnWidgets): string {
  const entries = [...widgets].flatMap(([table, columns]) => [...columns].map(([column, widget]) => [table, column, widget].join(NUL)));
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

export async function materializeFile(
  session: DuckDBConnection,
  conn: ConnectionConfig,
  widgets: FileColumnWidgets,
  { signal }: AbortOptions,
): Promise<void> {
  const extension = fileExtension(conn);
  const helper = EXTENSIONS[extension];
  if (helper) await session.run(`INSTALL ${helper}; LOAD ${helper};`);
  const schema = quoteIdentifier(FILE_CONNECTION_SCHEMA);
  await using source = await fileSource(conn, extension, { signal });
  await source.prepare(session);
  const tables = await fileTables(conn, extension, source);
  let loaded = 0;
  let firstError: unknown = null;
  for (const table of tables) {
    signal.throwIfAborted();
    try {
      const target = `${schema}.${quoteIdentifier(table.name)}`;
      await session.run(`CREATE TABLE ${target} AS SELECT * FROM ${table.source}`);
      await applyWidgetCasts(session, target, widgets.get(table.name));
      loaded++;
    } catch (e) {
      firstError ??= e;
    }
  }
  signal.throwIfAborted();
  if (loaded === 0 && firstError) throw firstError;
}
