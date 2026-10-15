export const FILE_CONNECTION_HOST = "storage";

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
  const ext = /\.([a-z0-9]+)$/i.exec(filename)?.[1]?.toLowerCase();
  return ext && ext in CONNECTION_FILE_TYPES ? (ext as ConnectionFileExtension) : null;
}
