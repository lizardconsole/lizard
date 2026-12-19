import "server-only";
import * as client from "openid-client";
import { z } from "zod";
import type { NextResponse } from "next/server";
import { authSettings, type SSOSettings } from "@/config/auth";
import { COOKIE_SECURE } from "@/config/security";
import { once } from "@/lib/promise";

export const SSO_FLOW_COOKIE = "lizard_sso_flow";

const SSO_FLOW_PATH = "/api/auth/sso";

const SSO_FLOW_MAX_AGE_SECONDS = 600;

export const SSO_CALLBACK_PATH = `${SSO_FLOW_PATH}/callback`;

const flowSchema = z.object({
  state: z.string().min(1),
  nonce: z.string().min(1),
  verifier: z.string().min(1),
  callback: z.url(),
  redirect: z.string(),
});

export type SSOFlow = z.infer<typeof flowSchema>;

export function requireSSO(): SSOSettings {
  const { sso } = authSettings();
  if (!sso) throw new Error("SSO is not configured");
  return sso;
}

function discover(): Promise<client.Configuration> {
  const sso = requireSSO();
  return client.discovery(
    sso.issuer,
    sso.clientId,
    undefined,
    client.ClientSecretBasic(sso.clientSecret),
    sso.issuer.protocol === "http:" ? { execute: [client.allowInsecureRequests] } : undefined,
  );
}

export function oidcConfiguration(): Promise<client.Configuration> {
  return once.cached(discover);
}

function firstHeaderValue(value: string | null): string | null {
  return value?.split(",")[0]?.trim() || null;
}

export function publicOrigin(req: Request): string {
  const { publicUrl } = authSettings();
  if (publicUrl) return publicUrl.origin;
  const url = new URL(req.url);
  const host = firstHeaderValue(req.headers.get("x-forwarded-host")) ?? req.headers.get("host") ?? url.host;
  const proto = firstHeaderValue(req.headers.get("x-forwarded-proto")) ?? url.protocol.slice(0, -1);
  return `${proto}://${host}`;
}

const RETURN_PATH_BASE = "http://lizard.invalid";

export function safeReturnPath(raw: string | null): string {
  if (!raw?.startsWith("/")) return "/";
  const url = URL.parse(raw, RETURN_PATH_BASE);
  if (!url || url.origin !== RETURN_PATH_BASE) return "/";
  if (url.pathname === "/login" || url.pathname.startsWith("/api/")) return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}

export function setFlowCookie(res: NextResponse, flow: SSOFlow): void {
  res.cookies.set(SSO_FLOW_COOKIE, Buffer.from(JSON.stringify(flow)).toString("base64url"), {
    httpOnly: true,
    sameSite: "lax",
    secure: COOKIE_SECURE,
    path: SSO_FLOW_PATH,
    maxAge: SSO_FLOW_MAX_AGE_SECONDS,
  });
}

export function clearFlowCookie(res: NextResponse): void {
  res.cookies.set(SSO_FLOW_COOKIE, "", { httpOnly: true, sameSite: "lax", secure: COOKIE_SECURE, path: SSO_FLOW_PATH, maxAge: 0 });
}

export function readFlowCookie(value: string | undefined): SSOFlow | null {
  if (!value) return null;
  try {
    const parsed = flowSchema.safeParse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function loginErrorUrl(origin: string, message: string): URL {
  const url = new URL("/login", origin);
  url.searchParams.set("error", message);
  return url;
}
