import * as client from "openid-client";
import { NextResponse } from "next/server";
import { ssoEnabled } from "@/config/auth";
import { logger } from "@/lib/logger";
import {
  SSO_CALLBACK_PATH,
  loginErrorUrl,
  oidcConfiguration,
  publicOrigin,
  requireSSO,
  safeReturnPath,
  setFlowCookie,
} from "@/lib/auth/oidc";

export async function GET(req: Request) {
  if (!ssoEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const origin = publicOrigin(req);
  const callback = new URL(SSO_CALLBACK_PATH, origin).toString();
  let issuer: string | undefined;
  try {
    const sso = requireSSO();
    issuer = sso.issuer.href;
    const config = await oidcConfiguration();
    const state = client.randomState();
    const nonce = client.randomNonce();
    const verifier = client.randomPKCECodeVerifier();
    const authorizationUrl = client.buildAuthorizationUrl(config, {
      redirect_uri: callback,
      scope: sso.scope,
      state,
      nonce,
      code_challenge: await client.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
    });
    const res = NextResponse.redirect(authorizationUrl);
    setFlowCookie(res, { state, nonce, verifier, callback, redirect: safeReturnPath(new URL(req.url).searchParams.get("redirect")) });
    return res;
  } catch (e) {
    logger.error(
      {
        issuer,
        redirectUri: callback,
        error: e instanceof Error ? e.message : String(e),
        causeMessage: e instanceof Error && e.cause instanceof Error ? e.cause.message : undefined,
        cause:
          "couldn't load the issuer's /.well-known/openid-configuration; check the issuer in LIZARD_SSO_URL and that Lizard can reach it",
      },
      "SSO sign-in could not start",
    );
    return NextResponse.redirect(loginErrorUrl(origin, "Single sign-on is unavailable right now. Try again shortly."));
  }
}
