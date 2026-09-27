import { isIP } from "node:net";

export interface DSNParams {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl?: boolean;
  options?: string | null;
}

function quote(v: string): string {
  return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function forMySQL(params: DSNParams): string {
  return `host=${quote(params.host)} port=${params.port} user=${quote(params.user)} password=${quote(params.password)} db=${quote(params.database)}`;
}

export function forPostgres(params: DSNParams): string {
  const ssl = params.ssl ? "?sslmode=require" : "";
  return `postgresql://${encodeURIComponent(params.user)}:${encodeURIComponent(params.password)}@${encodeURIComponent(params.host)}:${params.port}/${encodeURIComponent(params.database)}${ssl}`;
}

function quoteMongoHostToken(h: string, port: number): string {
  if (h.startsWith("[")) {
    const closeIdx = h.indexOf("]");
    if (closeIdx !== -1) {
      const address = h.slice(1, closeIdx);
      const rest = h.slice(closeIdx + 1);
      const explicitPort = rest.startsWith(":") ? rest.slice(1) : undefined;
      return `[${address}]:${explicitPort ?? port}`;
    }
  }
  if (isIP(h) === 6) return `[${h}]:${port}`;
  const i = h.lastIndexOf(":");
  if (i === -1) return encodeURIComponent(h);
  return `${encodeURIComponent(h.slice(0, i))}:${h.slice(i + 1)}`;
}

export function forMongo(params: DSNParams): string {
  const auth = params.user ? `${encodeURIComponent(params.user)}:${encodeURIComponent(params.password)}@` : "";
  const hostList = params.host
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean)
    .map((h) => (h.includes(":") ? quoteMongoHostToken(h, params.port) : `${encodeURIComponent(h)}:${params.port}`))
    .join(",");
  const isMultiHost = hostList.includes(",");
  const search = new URLSearchParams(params.options ?? "");
  if (!isMultiHost && !search.has("directConnection") && !search.has("replicaSet") && !search.has("readPreference")) {
    search.set("directConnection", "true");
  }
  if (!search.has("serverSelectionTimeoutMS")) search.set("serverSelectionTimeoutMS", "8000");
  if (!search.has("retryWrites")) search.set("retryWrites", "true");
  if (params.ssl && !search.has("tls") && !search.has("ssl")) search.set("tls", "true");
  const qs = search.toString();
  const dbSeg = params.database ? `/${encodeURIComponent(params.database)}` : "";
  return `mongodb://${auth}${hostList}${dbSeg}${qs ? `?${qs}` : ""}`;
}
