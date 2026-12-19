import { DEFAULT_PORTS, type DbEngine } from "@/lib/types";
import { fileStem } from "@/lib/connection-files";
import { STORAGE_FORMAT_IDS, storageConnectionFormat } from "@/lib/storage-formats";

export interface ParsedUri {
  engine: DbEngine;
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
  options: string | null;
  name: string;
}

const CONSUMED_PARAMS = new Set(["sslmode", "ssl"]);

const SCHEME_ENGINE: Record<string, DbEngine> = {
  "postgres:": "postgres",
  "postgresql:": "postgres",
  "mysql:": "mysql",
  "mongodb:": "mongo",
  "mongodb+srv:": "mongo",
};

function sslFromParams(searchParams: URLSearchParams): boolean {
  const sslmode = searchParams.get("sslmode");
  const sslQuery = searchParams.get("ssl");
  return sslmode === "require" || sslmode === "verify-full" || sslmode === "verify-ca" || sslmode === "true" || sslQuery === "true";
}

function finish(
  engine: DbEngine,
  host: string,
  port: number | undefined,
  database: string,
  user: string,
  password: string,
  ssl: boolean,
  searchParams: URLSearchParams,
): ParsedUri {
  const extra = new URLSearchParams();
  for (const [k, v] of searchParams) {
    if (!CONSUMED_PARAMS.has(k)) extra.append(k, v);
  }
  return {
    engine,
    host,
    port: port ?? DEFAULT_PORTS[engine],
    database,
    user,
    password,
    ssl,
    options: extra.toString() || null,
    name: (database || "db")
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "_")
      .replace(/^([0-9])/, "_$1"),
  };
}

function parseMongoUri(s: string): ParsedUri | null {
  const schemeMatch = s.match(/^mongodb(\+srv)?:\/\//i);
  if (!schemeMatch) return null;
  const isSrv = !!schemeMatch[1];
  let rest = s.slice(schemeMatch[0].length);

  const qIndex = rest.indexOf("?");
  const query = qIndex === -1 ? "" : rest.slice(qIndex + 1);
  rest = qIndex === -1 ? rest : rest.slice(0, qIndex);

  const slashIndex = rest.indexOf("/");
  const database = slashIndex === -1 ? "" : rest.slice(slashIndex + 1);
  const hostSection = slashIndex === -1 ? rest : rest.slice(0, slashIndex);

  const atIndex = hostSection.lastIndexOf("@");
  const userinfo = atIndex === -1 ? "" : hostSection.slice(0, atIndex);
  const hostList = atIndex === -1 ? hostSection : hostSection.slice(atIndex + 1);
  if (!hostList) return null;

  const colonIndex = userinfo.indexOf(":");
  const user = colonIndex === -1 ? userinfo : userinfo.slice(0, colonIndex);
  const password = colonIndex === -1 ? "" : userinfo.slice(colonIndex + 1);

  const hostTokens = hostList
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  if (!hostTokens.length) return null;

  const host = hostTokens
    .map((h) => {
      const i = h.lastIndexOf(":");
      return i === -1 ? decodeURIComponent(h) : `${decodeURIComponent(h.slice(0, i))}:${h.slice(i + 1)}`;
    })
    .join(",");

  const firstToken = hostTokens[0] ?? "";
  const firstHostPort = firstToken.includes(":") ? firstToken.slice(firstToken.lastIndexOf(":") + 1) : "";
  const firstPort = firstHostPort ? Number(firstHostPort) : undefined;
  if (firstPort !== undefined && !Number.isInteger(firstPort)) return null;

  const searchParams = new URLSearchParams(query);
  return finish(
    "mongo",
    host,
    firstPort,
    decodeURIComponent(database),
    decodeURIComponent(user),
    decodeURIComponent(password),
    isSrv || sslFromParams(searchParams),
    searchParams,
  );
}

const URI_IN_TEXT = new RegExp(`(?:postgres(?:ql)?|mysql|mongodb(?:\\+srv)?|${STORAGE_FORMAT_IDS.join("|")}):\\/\\/\\S+`, "i");

function storageDatabase(u: URL): string {
  const segments = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const named = segments.filter((segment) => !segment.includes("*"));
  return (segments.at(-1)?.includes("*") ? named.at(-1) : segments.at(-1)) ?? u.host;
}

function parseStorageUri(s: string): ParsedUri | null {
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (!u.host) return null;
  const database = storageDatabase(u);
  const stem = fileStem(database);
  return { ...finish("duckdb", `${u.protocol}//${u.host}${u.pathname}`, 0, stem, "", "", false, u.searchParams), database };
}

function extractUri(raw: string): string | null {
  const match = raw.trim().match(URI_IN_TEXT);
  return match ? match[0].replace(/["'`;,]+$/, "") : null;
}

export function parseConnectionUri(raw: string): ParsedUri | null {
  const s = extractUri(raw);
  if (!s) return null;
  if (/^mongodb(\+srv)?:\/\//i.test(s)) return parseMongoUri(s);
  if (storageConnectionFormat(s)) return parseStorageUri(s);

  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const engine = SCHEME_ENGINE[u.protocol];
  if (!engine) return null;
  return finish(
    engine,
    u.hostname || "localhost",
    u.port ? Number(u.port) : undefined,
    decodeURIComponent(u.pathname.replace(/^\//, "")),
    decodeURIComponent(u.username || ""),
    decodeURIComponent(u.password || ""),
    sslFromParams(u.searchParams),
    u.searchParams,
  );
}

export const parsePostgresUri = parseConnectionUri;
