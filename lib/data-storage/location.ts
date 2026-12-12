import { isAbsolute, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { StorageProvider } from "@/lib/types";
import { DATA_ROOT } from "@/config";
import { CrudError } from "@/lib/errors";

const PROVIDER_SCHEMES: Record<Exclude<StorageProvider, "local">, string[]> = {
  s3: ["s3://"],
  gcs: ["gs://", "gcs://"],
  azure: ["az://", "azure://", "abfss://"],
};

function withTrailingSlash(location: string): string {
  return location.endsWith("/") ? location : `${location}/`;
}

function dataRoot(): string {
  if (!DATA_ROOT) throw new CrudError("Local folders need LIZARD_DATA_ROOT to be set on the server");
  return resolve(fileURLToPath(DATA_ROOT));
}

function normalizeLocal(location: string): string {
  const path = location.startsWith("file://") ? fileURLToPath(location) : location;
  const root = dataRoot();
  const resolved = isAbsolute(path) ? resolve(path) : resolve(root, path);
  if (resolved !== root && !resolved.startsWith(`${root}${sep}`)) {
    throw new CrudError(`A local folder must be inside LIZARD_DATA_ROOT (${root})`);
  }
  return withTrailingSlash(resolved);
}

export function normalizeLocation(provider: StorageProvider, location: string): string {
  const trimmed = location.trim();
  if (provider === "local") return normalizeLocal(trimmed);
  const schemes = PROVIDER_SCHEMES[provider];
  if (!schemes.some((scheme) => trimmed.startsWith(scheme))) {
    throw new CrudError(`The location must start with ${schemes.join(" or ")}`);
  }
  if (schemes.includes(trimmed) || trimmed.split("/").filter(Boolean).length < 2) {
    throw new CrudError("The location must name a bucket or container, like s3://my-bucket/");
  }
  return withTrailingSlash(trimmed);
}

export interface StorageUrl {
  scheme: string;
  storage: string;
  path: string;
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function safeSegment(raw: string): string {
  const segment = decodeSegment(raw);
  if (segment === "." || segment === ".." || segment.includes("/") || segment.includes("\\")) {
    throw new CrudError(`Invalid path segment "${segment}"`);
  }
  return segment;
}

export function parseStorageUrl(url: string): StorageUrl {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new CrudError(`Invalid storage URL "${url}"`);
  }
  if (!parsed.host) throw new CrudError(`The URL must name a storage, like ${parsed.protocol}//my_storage/path`);
  const segments = parsed.pathname.split("/").filter(Boolean).map(safeSegment);
  const trailing = segments.length > 0 && parsed.pathname.endsWith("/") ? "/" : "";
  return { scheme: parsed.protocol.slice(0, -1), storage: parsed.host, path: segments.join("/") + trailing };
}

export function joinStoragePath(location: string, path: string): string {
  return `${location}${path}`;
}
