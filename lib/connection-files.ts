export const CONNECTION_FILE_TYPES = {
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  jsonl: "application/x-ndjson",
  ndjson: "application/x-ndjson",
  parquet: "application/vnd.apache.parquet",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  avro: "application/avro",
} as const;

export type ConnectionFileExtension = keyof typeof CONNECTION_FILE_TYPES;

const HEADER_ROW_EXTENSIONS = new Set<ConnectionFileExtension>(["csv", "tsv", "xlsx"]);

export interface FileConnectionOptions {
  filename: string | null;
  header: boolean;
}

export function parseFileOptions(options: string | null | undefined): FileConnectionOptions {
  const params = new URLSearchParams(options ?? "");
  return { filename: params.get("filename"), header: params.get("header") !== "false" };
}

export function formatFileOptions({ filename, header }: FileConnectionOptions): string {
  const params = new URLSearchParams();
  if (filename) params.set("filename", filename);
  params.set("header", String(header));
  return params.toString();
}

export function hasHeaderRow(filename: string): boolean {
  const extension = connectionFileExtension(filename);
  return extension !== null && HEADER_ROW_EXTENSIONS.has(extension);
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

export const STORAGE_CONNECTION_FORMATS = ["delta", "duckdb"] as const;

export type StorageConnectionFormat = (typeof STORAGE_CONNECTION_FORMATS)[number];

export function storageConnectionFormat(host: string): StorageConnectionFormat | null {
  const end = host.indexOf("://");
  if (end <= 0) return null;
  const scheme = host.slice(0, end).toLowerCase();
  return STORAGE_CONNECTION_FORMATS.find((format) => format === scheme) ?? null;
}

export function connectionFileExtension(filename: string): ConnectionFileExtension | null {
  const ext = /\.([a-z0-9]+)$/i.exec(filename)?.[1]?.toLowerCase();
  return ext && ext in CONNECTION_FILE_TYPES ? (ext as ConnectionFileExtension) : null;
}
