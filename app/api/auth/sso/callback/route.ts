import * as client from "openid-client";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ssoEnabled } from "@/config/auth";
import { logger } from "@/lib/logger";
import { logAudit } from "@/lib/metadata/store";
import { createSession } from "@/lib/auth/store";
import { setSessionCookie } from "@/lib/auth/cookie";
import { SSOError, signInWithSSO, type SSOClaims } from "@/lib/auth/sso";
import {
  SSO_FLOW_COOKIE,
  clearFlowCookie,
  loginErrorUrl,
  oidcConfiguration,
  publicOrigin,
  readFlowCookie,
  requireSSO,
} from "@/lib/auth/oidc";

function stringClaim(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function booleanClaim(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

function failureMessage(e: unknown): string {
  if (e instanceof SSOError) return e.message;
  if (e instanceof client.AuthorizationResponseError) {
    return e.error === "access_denied"
      ? "Sign-in was cancelled or denied by your identity provider."
      : "Your identity provider rejected the sign-in.";
  }
  return "Single sign-on failed. Try again, or ask your admin to check the SSO configuration.";
}

export async function GET(req: Request) {
  if (!ssoEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const flow = readFlowCookie((await cookies()).get(SSO_FLOW_COOKIE)?.value);
  const origin = flow ? new URL(flow.callback).origin : publicOrigin(req);

  function failWith(message: string): NextResponse {
    const res = NextResponse.redirect(loginErrorUrl(origin, message));
    clearFlowCookie(res);
    return res;
  }

  if (!flow) return failWith("Your sign-in session expired. Try again.");

  try {
    const sso = requireSSO();
    const config = await oidcConfiguration();
    const current = new URL(flow.callback);
    current.search = new URL(req.url).search;
    const tokens = await client.authorizationCodeGrant(config, current, {
      pkceCodeVerifier: flow.verifier,
      expectedState: flow.state,
      expectedNonce: flow.nonce,
      idTokenExpected: true,
    });
    const idToken = tokens.claims();
    if (!idToken) throw new SSOError("Your identity provider didn't return an ID token.");
    const claims: SSOClaims = {
      issuer: idToken.iss,
      subject: idToken.sub,
      email: stringClaim(idToken.email),
      emailVerified: booleanClaim(idToken.email_verified),
      name: stringClaim(idToken.name),
      roles: idToken.roles,
    };
    const user = await signInWithSSO(claims, { domains: sso.domains });
    const { token } = await createSession(user.id);
    logAudit({ actor: user.id, action: "sso_login", sql: user.email });
    const res = NextResponse.redirect(new URL(flow.redirect, origin));
    clearFlowCookie(res);
    setSessionCookie(res, token);
    return res;
  } catch (e) {
    if (!(e instanceof SSOError)) logger.warn({ err: e instanceof Error ? e.message : String(e) }, "SSO callback failed");
    return failWith(failureMessage(e));
  }
}
