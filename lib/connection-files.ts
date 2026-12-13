import { FILE_TYPES, fileTypeOf, type FileType, type UploadFileExtension } from "@/lib/file-types";
import type { DbEngine } from "@/lib/types";
import { lakeStorageFormat } from "@/lib/storage-formats";

export { fileStem, stripCompression } from "@/lib/file-types";

export type ConnectionFileExtension = UploadFileExtension;

export const CONNECTION_FILE_TYPES = Object.fromEntries(
  FILE_TYPES.flatMap((type: FileType) => (type.mime ? type.extensions.map((ext) => [ext, type.mime]) : [])),
) as Record<ConnectionFileExtension, string>;

export interface FileConnectionOptions {
  filename: string | null;
  headerRow: number;
  hiveLayout: boolean;
}

export const HIVE_LAYOUT_OPTION = "layout=hive";

export interface SchemaSupport {
  engine: DbEngine;
  host: string;
  options: string | null;
}

export const DEFAULT_HEADER_ROW = 1;

export function parseHeaderRow(value: string | null): number {
  if (value === null || value === "true") return DEFAULT_HEADER_ROW;
  if (value === "false") return 0;
  const row = Number(value);
  return Number.isInteger(row) && row >= 0 ? row : DEFAULT_HEADER_ROW;
}

export function parseFileOptions(options: string | null | undefined): FileConnectionOptions {
  const params = new URLSearchParams(options ?? "");
  return {
    filename: params.get("filename"),
    headerRow: parseHeaderRow(params.get("header")),
    hiveLayout: params.get("layout") === "hive",
  };
}

export function formatFileOptions({ filename, headerRow }: Omit<FileConnectionOptions, "hiveLayout">): string {
  const params = new URLSearchParams();
  if (filename) params.set("filename", filename);
  params.set("header", String(headerRow));
  return params.toString();
}

export function supportsSchemas({ engine, host, options }: SchemaSupport): boolean {
  if (engine === "postgres") return true;
  return engine === "duckdb" && lakeStorageFormat(host) !== null && parseFileOptions(options).hiveLayout;
}

export function hasHeaderRow(filename: string): boolean {
  return fileTypeOf(filename)?.type.headerRow === true;
}

export const CONNECTION_FILE_EXTENSIONS = Object.keys(CONNECTION_FILE_TYPES) as ConnectionFileExtension[];

export const CONNECTION_FILE_ACCEPT = CONNECTION_FILE_EXTENSIONS.map((ext) => `.${ext}`).join(",");

export const UNSUPPORTED_FILE_MESSAGE = `Unsupported file type — use ${CONNECTION_FILE_EXTENSIONS.map((e) => `.${e}`).join(", ")}`;

export interface UploadedConnectionFile {
  key: string;
  href: string;
  filename: string;
  extension: ConnectionFileExtension;
  size: number;
}

export function connectionFileExtension(filename: string): ConnectionFileExtension | null {
  const match = fileTypeOf(filename);
  if (!match || match.compressed || !match.type.mime) return null;
  return match.extension as ConnectionFileExtension;
}
