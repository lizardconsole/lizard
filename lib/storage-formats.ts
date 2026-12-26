export const STORAGE_FORMAT_IDS = ["delta", "iceberg", "duckdb"] as const;

export type StorageFormatId = (typeof STORAGE_FORMAT_IDS)[number];

export interface LakeTableFormat {
  tableMarker: string;
  logFolder: string;
  logFiles: string;
  duckdbExtension: string;
  scan: string;
  attachType: string | null;
  pinSnapshot: boolean;
  setup: string[];
}

export interface StorageFormat {
  id: StorageFormatId;
  label: string;
  example: string;
  pathPlaceholder: string;
  lake: LakeTableFormat | null;
}

export const STORAGE_FORMATS: Record<StorageFormatId, StorageFormat> = {
  delta: {
    id: "delta",
    label: "Delta Lake",
    example: "delta://storage/path",
    pathPlaceholder: "sales",
    lake: {
      tableMarker: "_delta_log",
      logFolder: "_delta_log",
      logFiles: "*",
      duckdbExtension: "delta",
      scan: "delta_scan",
      attachType: "delta",
      pinSnapshot: true,
      setup: [],
    },
  },
  iceberg: {
    id: "iceberg",
    label: "Apache Iceberg",
    example: "iceberg://storage/path",
    pathPlaceholder: "warehouse",
    lake: {
      tableMarker: "metadata/*.metadata.json",
      logFolder: "metadata",
      logFiles: "*.metadata.json",
      duckdbExtension: "iceberg",
      scan: "iceberg_scan",
      attachType: null,
      pinSnapshot: false,
      setup: ["SET GLOBAL unsafe_enable_version_guessing = true"],
    },
  },
  duckdb: {
    id: "duckdb",
    label: "DuckDB file",
    example: "duckdb://storage/orders.xlsx",
    pathPlaceholder: "orders.xlsx",
    lake: null,
  },
};

export function isStorageFormatId(value: string): value is StorageFormatId {
  return (STORAGE_FORMAT_IDS as readonly string[]).includes(value);
}

export function storageConnectionFormat(host: string): StorageFormatId | null {
  const end = host.indexOf("://");
  if (end <= 0) return null;
  const scheme = host.slice(0, end);
  return isStorageFormatId(scheme) ? scheme : null;
}

export interface LakeStorageFormat extends StorageFormat {
  lake: LakeTableFormat;
}

export function lakeStorageFormat(host: string): LakeStorageFormat | null {
  const id = storageConnectionFormat(host);
  if (!id) return null;
  const format = STORAGE_FORMATS[id];
  return hasLake(format) ? format : null;
}

export function isLakeFormat(id: StorageFormatId): boolean {
  return STORAGE_FORMATS[id].lake !== null;
}

function hasLake(format: StorageFormat): format is LakeStorageFormat {
  return format.lake !== null;
}

export const LAKE_FORMATS: LakeStorageFormat[] = Object.values(STORAGE_FORMATS).filter(hasLake);
