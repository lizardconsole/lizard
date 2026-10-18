import { pathToFileURL } from "node:url";
import { CrudError } from "@/lib/errors";
import { resolveFromCwd } from "@/lib/resolve-path";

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

const FILE_PREFIX = "file://";

function parseLocal(raw: string): LocalStorageConfig {
  const location = decodeURIComponent(raw.slice(FILE_PREFIX.length));
  if (!location) throw new CrudError("LIZARD_STORAGE_URL file:// location is empty", 500);
  const root = pathToFileURL(resolveFromCwd(location)).href;
  return { kind: "file", root: root.endsWith("/") ? root : `${root}/` };
}

function parseS3(raw: string): S3StorageConfig {
  const url = new URL(raw);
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

export function parseStorageUrl(raw: string): StorageConfig {
  const value = raw.trim();
  if (value.startsWith(FILE_PREFIX)) return parseLocal(value);
  if (value.startsWith("s3://")) return parseS3(value);
  throw new CrudError("LIZARD_STORAGE_URL must start with file:// or s3://", 500);
}

export function isStorageConfigured(): boolean {
  return Boolean((process.env.LIZARD_STORAGE_URL ?? process.env.LIZARD_STORAGE)?.trim());
}

export function readStorageConfig(): StorageConfig {
  const raw = process.env.LIZARD_STORAGE_URL ?? process.env.LIZARD_STORAGE;
  if (!raw?.trim()) throw new CrudError("File storage is not configured — set LIZARD_STORAGE_URL", 503);
  return parseStorageUrl(raw);
}
