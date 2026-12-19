import "server-only";
import { env } from "./env";

const AUTH_MODES = new Set(["password", "sso", "hybrid"] as const);

export type AuthMode = typeof AUTH_MODES extends ReadonlySet<infer T> ? T : never;

const DEFAULT_SCOPE = "openid email profile";

const DEFAULT_PROVIDER_NAME = "SSO";

export type SessionLoginMethod = "password" | "sso";

export const DEFAULT_SESSION_TTL_DAYS: Record<SessionLoginMethod, number> = {
  password: 30,
  sso: 1,
};

export interface SSOSettings {
  issuer: URL;
  clientId: string;
  clientSecret: string;
  name: string;
  domains: string[];
  scope: string;
}

export interface AuthSettings {
  mode: AuthMode;
  sso: SSOSettings | null;
  publicUrl: URL | null;
}

export interface AuthEnv {
  mode: AuthMode | undefined;
  ssoUrl: string | undefined;
  publicUrl: string | undefined;
}

function isLocalhost(url: URL): boolean {
  return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
}

function decode(part: string, what: string, host: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    throw new Error(`LIZARD_SSO_URL for ${host} has a ${what} with an invalid "%" escape`);
  }
}

export function parseSSOUrl(raw: string): SSOSettings {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("LIZARD_SSO_URL is not a valid URL — percent-encode special characters in the client id and secret");
  }
  const host = url.host;
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalhost(url))) {
    throw new Error(`LIZARD_SSO_URL for ${host} must use https`);
  }
  const clientId = decode(url.username, "client id", host);
  const clientSecret = decode(url.password, "client secret", host);
  if (!clientId || !clientSecret) {
    throw new Error(`LIZARD_SSO_URL for ${host} needs credentials: https://CLIENT_ID:CLIENT_SECRET@${host}${url.pathname}`);
  }
  const params = url.searchParams;
  const domains = [
    ...new Set(
      params
        .getAll("domain")
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  const issuer = new URL(`${url.protocol}//${host}${url.pathname.replace(/\/+$/, "")}`);
  return {
    issuer,
    clientId,
    clientSecret,
    name: params.get("name")?.trim() || DEFAULT_PROVIDER_NAME,
    domains,
    scope: params.get("scope")?.trim() || DEFAULT_SCOPE,
  };
}

function parsePublicUrl(raw: string | undefined): URL | null {
  if (raw === undefined) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`LIZARD_PUBLIC_URL is not a valid URL (got "${raw}")`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("LIZARD_PUBLIC_URL must be an http(s) URL");
  return new URL(url.origin);
}

export function parseAuthSettings(vars: AuthEnv): AuthSettings {
  const mode = vars.mode ?? (vars.ssoUrl === undefined ? "password" : "sso");
  if (mode === "password" && vars.ssoUrl !== undefined) {
    throw new Error("LIZARD_SSO_URL is set but LIZARD_AUTH_MODE=password — remove one of them");
  }
  if (mode !== "password" && vars.ssoUrl === undefined) {
    throw new Error(`LIZARD_SSO_URL is required when LIZARD_AUTH_MODE=${mode}`);
  }
  return {
    mode,
    sso: vars.ssoUrl === undefined ? null : parseSSOUrl(vars.ssoUrl),
    publicUrl: parsePublicUrl(vars.publicUrl),
  };
}

let cached: AuthSettings | null = null;

export function authSettings(): AuthSettings {
  cached ??= parseAuthSettings({
    mode: env.oneOf("LIZARD_AUTH_MODE", AUTH_MODES),
    ssoUrl: env("LIZARD_SSO_URL"),
    publicUrl: env("LIZARD_PUBLIC_URL"),
  });
  return cached;
}

export function passwordLoginEnabled(): boolean {
  return authSettings().mode !== "sso";
}

export function ssoEnabled(): boolean {
  return authSettings().mode !== "password";
}

export function sessionTtlDays(method: SessionLoginMethod): number {
  const name = method === "sso" ? "LIZARD_SSO_SESSION_TTL_DAYS" : "LIZARD_PASSWORD_SESSION_TTL_DAYS";
  return env.int(name, DEFAULT_SESSION_TTL_DAYS[method], { min: 1 });
}
