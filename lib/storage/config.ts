import { env } from "@/config/env";
import { CrudError } from "@/lib/errors";

export interface LocalStorageConfig {
  kind: "file";
  root: string;
}

export interface S3StorageConfig {
  kind: "s3";
  accessKeyId: string;
  secretAccessKey: string;
  endpoint: string;
  bucket: string;
  prefix: string | undefined;
  region: string;
  forcePathStyle: boolean;
}

export type StorageConfig = LocalStorageConfig | S3StorageConfig;

function parseLocal(url: URL): LocalStorageConfig {
  if (url.pathname === "/") throw new CrudError("LIZARD_STORAGE_URL file:// location is empty", 500);
  return { kind: "file", root: url.href.endsWith("/") ? url.href : `${url.href}/` };
}

function parseS3(url: URL): S3StorageConfig {
  const bucket = decodeURIComponent(url.pathname.replace(/^\/+|\/+$/g, ""));
  if (!url.username || !url.password) throw new CrudError("LIZARD_STORAGE_URL s3:// is missing <key>:<secret>", 500);
  if (!url.host) throw new CrudError("LIZARD_STORAGE_URL s3:// is missing a domain", 500);
  if (!bucket) throw new CrudError("LIZARD_STORAGE_URL s3:// is missing a bucket name", 500);
  const urlStyle = url.searchParams.get("url_style") ?? "path";
  if (urlStyle !== "path" && urlStyle !== "vhost") throw new CrudError("LIZARD_STORAGE_URL url_style must be path or vhost", 500);
  const protocol = url.searchParams.get("use_ssl") === "false" ? "http" : "https";
  return {
    kind: "s3",
    accessKeyId: decodeURIComponent(url.username),
    secretAccessKey: decodeURIComponent(url.password),
    endpoint: `${protocol}://${url.host}`,
    bucket,
    prefix: url.searchParams.get("prefix") || undefined,
    region: url.searchParams.get("region") ?? "us-east-1",
    forcePathStyle: urlStyle === "path",
  };
}

export function parseStorageUrl(url: URL): StorageConfig {
  if (url.protocol === "file:") return parseLocal(url);
  if (url.protocol === "s3:") return parseS3(url);
  throw new CrudError("LIZARD_STORAGE_URL must start with file:// or s3://", 500);
}

function storageUrl(): URL | undefined {
  return env.url("LIZARD_STORAGE_URL") ?? env.url("LIZARD_STORAGE");
}

export function isStorageConfigured(): boolean {
  return storageUrl() !== undefined;
}

export function readStorageConfig(): StorageConfig {
  const url = storageUrl();
  if (!url) throw new CrudError("File storage is not configured — set LIZARD_STORAGE_URL", 503);
  return parseStorageUrl(url);
}
