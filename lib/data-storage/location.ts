import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { DataStorage, StorageProvider } from "@/lib/types";
import { DATA_ROOT } from "@/config";
import { CrudError } from "@/lib/errors";
import { fileUrlPath } from "@/lib/resolve-path";
import { joinLocation, trimLeadingSlashes } from "./location-rules";

const PROVIDER_SCHEMES: Record<Exclude<StorageProvider, "local">, string[]> = {
  s3: ["s3://"],
  gcs: ["gs://", "gcs://"],
  azure: ["az://", "azure://", "abfss://"],
};

function dataRoot(): string {
  if (!DATA_ROOT) throw new CrudError("Local folders need LIZARD_DATA_ROOT to be set on the server");
  return resolve(fileURLToPath(DATA_ROOT));
}

function insideDataRoot(path: string): string {
  const root = dataRoot();
  const resolved = resolve(root, path);
  if (resolved !== root && !resolved.startsWith(`${root}${sep}`)) {
    throw new CrudError(`A local folder must be inside LIZARD_DATA_ROOT (${root})`);
  }
  return path.endsWith("/") && resolved !== sep ? `${resolved}/` : resolved;
}

const FILE_SCHEME = "file://";

function normalizeLocal(location: string): string {
  if (location === "") return `${FILE_SCHEME}${insideDataRoot("./")}`;
  const parsed = URL.parse(location);
  if (!parsed || parsed.protocol !== "file:") throw new CrudError("A local location must start with file://, like file://./files/");
  if (parsed.search || parsed.hash) throw new CrudError('The location has "?" or "#" in its path — percent-encode them as %3F and %23');
  let path: string;
  try {
    path = fileUrlPath(parsed);
  } catch {
    throw new CrudError('The location has a "%" that isn\'t a valid escape — write a literal % as %25');
  }
  return `${FILE_SCHEME}${insideDataRoot(path === "" ? "./" : path)}`;
}

export function normalizeLocation(provider: StorageProvider, location: string): string {
  const trimmed = location.trim();
  if (provider === "local") return normalizeLocal(trimmed);
  const schemes = PROVIDER_SCHEMES[provider];
  const [defaultScheme = ""] = schemes;
  if (trimmed === "") return defaultScheme;
  if (!schemes.some((scheme) => trimmed.startsWith(scheme))) {
    throw new CrudError(`The location must start with ${schemes.join(" or ")}`);
  }
  if (trimmed === "abfss://") {
    throw new CrudError("An abfss:// location must name a container, like abfss://container@account.dfs.core.windows.net/");
  }
  return trimmed;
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
  const path = parsed.pathname
    .split("/")
    .map((segment) => (segment === "" ? "" : safeSegment(segment)))
    .join("/");
  return { scheme: parsed.protocol.slice(0, -1), storage: parsed.host, path: trimLeadingSlashes(path) };
}

export function joinStoragePath({ provider, location }: Pick<DataStorage, "provider" | "location">, path: string): string {
  const joined = joinLocation(location, path);
  return provider === "local" ? insideDataRoot(joined.slice(FILE_SCHEME.length)) : joined;
}
