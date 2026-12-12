import { createWriteStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { fileURLToPath } from "node:url";
import type { DuckDBConnection } from "@duckdb/node-api";
import { FILE_CONNECTION_SCHEMA, type AbortOptions, type ConnectionConfig } from "@/lib/types";
import { fileStem, parseFileOptions } from "@/lib/connection-files";
import { fileTypeOf, type FileType, type MatchedFileType } from "@/lib/file-types";
import { openFileRange } from "@/lib/data-storage/range-reader";
import { resolveStorageUrl } from "@/lib/data-storage/store";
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
  resolve?(session: DuckDBConnection): Promise<string>;
}

const LAST_EXCEL_COLUMN = "XFD";
const LAST_EXCEL_ROW = 1_048_576;

function columnLetters(index: number): string {
  let letters = "";
  for (let n = index; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

async function sheetFromRow(session: DuckDBConnection, file: string, sheet: string, headerRow: number): Promise<string> {
  const sheetArg = `sheet=${quoteLiteral(sheet)}`;
  const probe = await session.runAndReadAll(
    `SELECT * FROM read_xlsx(${file}, ${sheetArg}, range='A${headerRow}:${LAST_EXCEL_COLUMN}${headerRow}', header=false, all_varchar=true)`,
  );
  const cells = probe.getRows()[0] ?? [];
  let width = cells.length;
  while (width > 0 && (cells[width - 1] === null || cells[width - 1] === "")) width--;
  if (width === 0) throw new Error(`Row ${headerRow} of sheet "${sheet}" is empty`);
  const range = `A${headerRow}:${columnLetters(width)}${LAST_EXCEL_ROW}`;
  return `read_xlsx(${file}, ${sheetArg}, range='${range}', header=true, all_varchar=true, stop_at_empty=true)`;
}

export type FileColumnWidgets = Map<string, Map<string, string>>;

function fileType(conn: ConnectionConfig): MatchedFileType {
  const match = fileTypeOf(conn.host);
  if (!match) throw new Error(`Unsupported file type for connection "${conn.name}"`);
  return match;
}

function diskSource(path: string, cleanup: () => Promise<void>): FileSource {
  return {
    path,
    async prepare() {},
    open: () => openFileRange(path),
    async version() {
      const { size, mtimeMs } = await stat(path);
      return `${size}:${mtimeMs}`;
    },
    [Symbol.asyncDispose]: cleanup,
  };
}

async function uploadSource(conn: ConnectionConfig, extension: string, { signal }: AbortOptions): Promise<FileSource> {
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

function fileSource(conn: ConnectionConfig, extension: string, opts: AbortOptions): Promise<FileSource> {
  if (isStorageFile(conn)) return storageFileSource(conn, opts);
  return uploadSource(conn, extension, opts);
}

async function sourceSheets(source: FileSource): Promise<string[]> {
  await using reader = await source.open();
  return await workbookSheets(reader);
}

export async function checkStorageFile(conn: ConnectionConfig, opts: AbortOptions): Promise<void> {
  const { type } = fileType(conn);
  const { storage } = await resolveStorageUrl(conn.host);
  await using source = await storageFileSource(conn, opts);
  await source.version();
  if (type.sheets && storage.provider === "local" && (await sourceSheets(source)).length === 0) {
    throw new Error("The workbook has no sheets");
  }
}

export function singleTableName(conn: ConnectionConfig): string {
  const stem = fileStem(conn.database);
  return (
    stem
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "data"
  );
}

export async function fileTables(conn: ConnectionConfig, type: FileType, source: FileSource): Promise<FileTable[]> {
  const query = type.query;
  if (!query) throw new Error(`${type.label} files can't be read as tables`);
  const file = quoteLiteral(source.path);
  const headerRow = type.headerRow ? parseFileOptions(conn.options).headerRow : 0;
  if (!type.sheets) return [{ name: singleTableName(conn), source: query(file, { headerRow }) }];
  const sheets = await sourceSheets(source);
  return sheets.map((sheet) => {
    const base = query(file, { headerRow, sheet });
    if (headerRow <= 1) return { name: sheet, source: base };
    return { name: sheet, source: base, resolve: (session) => sheetFromRow(session, file, sheet, headerRow) };
  });
}

export async function fileColumnWidgets(conn: ConnectionConfig): Promise<FileColumnWidgets> {
  const widgets: FileColumnWidgets = new Map();
  if (!fileTypeOf(conn.host)?.type.sheets) return widgets;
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
  const { type, extension } = fileType(conn);
  if (type.duckdbExtension) await session.run(`INSTALL ${type.duckdbExtension}; LOAD ${type.duckdbExtension};`);
  const schema = quoteIdentifier(FILE_CONNECTION_SCHEMA);
  await using source = await fileSource(conn, extension, { signal });
  await source.prepare(session);
  const tables = await fileTables(conn, type, source);
  let loaded = 0;
  let firstError: unknown = null;
  for (const table of tables) {
    signal.throwIfAborted();
    try {
      const target = `${schema}.${quoteIdentifier(table.name)}`;
      const from = table.resolve ? await table.resolve(session) : table.source;
      await session.run(`CREATE TABLE ${target} AS SELECT * FROM ${from}`);
      await applyWidgetCasts(session, target, widgets.get(table.name));
      loaded++;
    } catch (e) {
      firstError ??= e;
    }
  }
  signal.throwIfAborted();
  if (loaded === 0 && firstError) throw firstError;
}
