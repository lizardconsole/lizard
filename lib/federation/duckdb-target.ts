import { fileURLToPath } from "node:url";

export interface MemoryTarget {
  kind: "memory";
}

export interface FileTarget {
  kind: "file";
  directory: string;
}

export interface ServerTarget {
  kind: "server";
  uri: string;
  token: string;
  ssl: boolean;
}

export type DuckDBTarget = MemoryTarget | FileTarget | ServerTarget;

const MIN_TOKEN_LENGTH = 4;

function fail(url: URL, reason: string): never {
  throw new Error(`LIZARD_DUCKDB_URL (${redactDuckDBUrl(url)}) ${reason}`);
}

function assertOnlyParams(url: URL, allowed: string[]): void {
  const unknown = [...url.searchParams.keys()].filter((key) => !allowed.includes(key));
  if (unknown.length) fail(url, `has unknown parameter${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}`);
}

export function parseDuckDBTarget(url: URL): DuckDBTarget {
  switch (url.protocol) {
    case "memory:":
      assertOnlyParams(url, []);
      return { kind: "memory" };
    case "file:": {
      assertOnlyParams(url, []);
      const directory = fileURLToPath(url);
      if (directory === "/") fail(url, "needs a directory, e.g. file:///var/lib/lizard/duckdb");
      return { kind: "file", directory };
    }
    case "http:":
    case "https:": {
      assertOnlyParams(url, ["token"]);
      if (!url.port) fail(url, "needs a port, e.g. http://localhost:9494?token=…");
      if (url.pathname !== "/") fail(url, "must not have a path");
      const token = url.searchParams.get("token") ?? "";
      if (token.length < MIN_TOKEN_LENGTH) fail(url, `needs ?token= of at least ${MIN_TOKEN_LENGTH} characters`);
      return { kind: "server", uri: `quack:${url.hostname}:${url.port}`, token, ssl: url.protocol === "https:" };
    }
    default:
      fail(url, "must use memory://, file:///<dir>, http:// or https://");
  }
}

export function redactDuckDBUrl(url: URL): string {
  const copy = new URL(url.href);
  if (copy.searchParams.has("token")) copy.searchParams.set("token", "***");
  if (copy.password) copy.password = "***";
  return copy.href.replace("token=%2A%2A%2A", "token=***");
}
