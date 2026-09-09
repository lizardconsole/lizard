import ConnectionString from "mongodb-connection-string-url";
import { DEFAULT_PORTS, type DbEngine } from "@/lib/types";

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
  return (
    sslmode === "require" ||
    sslmode === "verify-full" ||
    sslmode === "verify-ca" ||
    sslmode === "true" ||
    sslQuery === "true"
  );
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
  let cs: ConnectionString;
  try {
    cs = new ConnectionString(s);
  } catch {
    return null;
  }
  const host = cs.hosts
    .map((h) => {
      const i = h.lastIndexOf(":");
      return i === -1 ? decodeURIComponent(h) : `${decodeURIComponent(h.slice(0, i))}:${h.slice(i + 1)}`;
    })
    .join(",");
  const firstPort = cs.hosts[0]?.includes(":")
    ? Number(cs.hosts[0].slice(cs.hosts[0].lastIndexOf(":") + 1))
    : undefined;
  const searchParams = new URLSearchParams(cs.searchParams.toString());
  return finish(
    "mongo",
    host,
    firstPort,
    decodeURIComponent(cs.pathname.replace(/^\//, "")),
    decodeURIComponent(cs.username || ""),
    decodeURIComponent(cs.password || ""),
    cs.protocol === "mongodb+srv:" || sslFromParams(searchParams),
    searchParams,
  );
}

export function parseConnectionUri(raw: string): ParsedUri | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^mongodb(\+srv)?:\/\//i.test(s)) return parseMongoUri(s);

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
