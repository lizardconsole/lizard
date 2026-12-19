import * as client from "openid-client";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ssoEnabled } from "@/config/auth";
import { logger } from "@/lib/logger";
import { isPlainObject } from "@/lib/utils";
import { logAudit } from "@/lib/metadata/audit";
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

type SSOStep = "discovery" | "token exchange" | "sign-in";

interface FailureContext {
  step: SSOStep;
  issuer: string | undefined;
  redirectUri: string;
  claimNames: string[] | undefined;
}

const TOKEN_ERROR_HINTS: Record<string, string> = {
  invalid_client: "the identity provider rejected the client id or secret in LIZARD_SSO_URL",
  invalid_grant:
    "the identity provider rejected the authorization code; usually the redirect URI registered there doesn't exactly match redirectUri, or the code expired or was already used",
  unauthorized_client: "this client isn't allowed to use the authorization code flow at the identity provider",
  invalid_request: "the identity provider rejected the token request; check the redirect URI and PKCE settings for this client",
  access_denied: "the user cancelled, or the identity provider denied this user access to the client",
};

function causeDetails(cause: unknown): Record<string, unknown> {
  if (cause instanceof Error) return { causeMessage: cause.message };
  if (!isPlainObject(cause)) return {};
  const { claim, expected } = cause as Record<string, unknown>;
  return claim === undefined ? {} : { claim, expected };
}

function failureDetails(e: unknown, context: FailureContext): Record<string, unknown> {
  const base = { step: context.step, issuer: context.issuer, redirectUri: context.redirectUri };
  if (e instanceof SSOError) return { ...base, reason: e.message, ...e.details, claimNames: context.claimNames };
  if (e instanceof client.AuthorizationResponseError || e instanceof client.ResponseBodyError) {
    return {
      ...base,
      error: e.error,
      errorDescription: e.error_description,
      ...(e instanceof client.ResponseBodyError && { status: e.status }),
      cause: TOKEN_ERROR_HINTS[e.error] ?? "the identity provider returned an OAuth error",
    };
  }
  const message = e instanceof Error ? e.message : String(e);
  const code = e instanceof Error && "code" in e && typeof e.code === "string" ? e.code : undefined;
  const details = { ...base, error: message, code, ...(e instanceof Error ? causeDetails(e.cause) : {}) };
  if (context.step === "discovery") {
    return {
      ...details,
      cause:
        "couldn't load the issuer's /.well-known/openid-configuration; check the issuer in LIZARD_SSO_URL and that Lizard can reach it",
    };
  }
  if (code === "OAUTH_JWT_CLAIM_COMPARISON_FAILED") {
    return { ...details, cause: "an ID token claim didn't match; iss must equal the issuer and aud the client id" };
  }
  return details;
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

  if (!flow) {
    logger.warn(
      {
        cause:
          "the sign-in cookie is missing, expired (10 minutes) or invalid: the callback was opened in another browser, or the cookie was dropped because LIZARD_PUBLIC_URL's scheme or host doesn't match the address used",
        origin,
      },
      "SSO callback failed",
    );
    return failWith("Your sign-in session expired. Try again.");
  }

  const context: FailureContext = { step: "discovery", issuer: undefined, redirectUri: flow.callback, claimNames: undefined };
  try {
    const sso = requireSSO();
    context.issuer = sso.issuer.href;
    const config = await oidcConfiguration();
    context.step = "token exchange";
    const current = new URL(flow.callback);
    current.search = new URL(req.url).search;
    const tokens = await client.authorizationCodeGrant(config, current, {
      pkceCodeVerifier: flow.verifier,
      expectedState: flow.state,
      expectedNonce: flow.nonce,
      idTokenExpected: true,
    });
    context.step = "sign-in";
    const idToken = tokens.claims();
    if (!idToken)
      throw new SSOError("Your identity provider didn't return an ID token.", {
        cause: "the token response has no id_token; request the openid scope",
      });
    context.claimNames = Object.keys(idToken);
    const claims: SSOClaims = {
      issuer: idToken.iss,
      subject: idToken.sub,
      email: stringClaim(idToken.email),
      emailVerified: booleanClaim(idToken.email_verified),
      name: stringClaim(idToken.name),
      roles: idToken.roles,
    };
    const user = await signInWithSSO(claims, { domains: sso.domains });
    const { token, maxAgeSeconds } = await createSession(user.id, "sso");
    logAudit({ actor: user.id, action: "sso_login", sql: user.email });
    const res = NextResponse.redirect(new URL(flow.redirect, origin));
    clearFlowCookie(res);
    setSessionCookie(res, token, maxAgeSeconds);
    return res;
  } catch (e) {
    logger.warn(failureDetails(e, context), "SSO callback failed");
    return failWith(failureMessage(e));
  }
}
