export type StorageProvider = "s3" | "gcs" | "azure" | "local";

export const STORAGE_PROVIDERS: StorageProvider[] = ["s3", "gcs", "azure", "local"];

export const STORAGE_PROVIDER_LABELS: Record<StorageProvider, string> = {
  s3: "S3 / S3-compatible",
  gcs: "Google Cloud Storage",
  azure: "Azure Blob Storage",
  local: "Local folder",
};

export type StorageUrlStyle = "path" | "vhost";

export interface StorageOptions {
  region?: string | undefined;
  endpoint?: string | undefined;
  urlStyle?: StorageUrlStyle | undefined;
  useSsl?: boolean | undefined;
}

export interface StorageSecret {
  keyId?: string | undefined;
  secret?: string | undefined;
  connectionString?: string | undefined;
}

export interface DataStorage {
  id: string;
  name: string;
  label: string | null;
  provider: StorageProvider;
  location: string;
  options: StorageOptions;
  secret: StorageSecret;
  createdAt: string;
}

export interface StorageSummary extends Omit<DataStorage, "secret"> {
  keyId: string | null;
  hasSecret: boolean;
}
