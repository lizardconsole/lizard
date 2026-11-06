import { describe, it, expect } from "vitest";
import { parseAuthSettings, parseSSOUrl } from "@/config/auth";
import { env } from "@/config/env";
import { safeReturnPath } from "@/lib/auth/oidc";
import { parseRoleClaim } from "@/lib/auth/sso-roles";

const SSO_URL = "https://client-id:s3cr%40t@acme.okta.com/oauth2/default/?name=Okta&domain=Acme.io&domain=acme2.io&domain=acme.io";

describe("parseSSOUrl", () => {
  it("splits issuer, credentials and options", () => {
    const sso = parseSSOUrl(SSO_URL);
    expect(sso.issuer.href).toBe("https://acme.okta.com/oauth2/default");
    expect(sso.clientId).toBe("client-id");
    expect(sso.clientSecret).toBe("s3cr@t");
    expect(sso.name).toBe("Okta");
    expect(sso.domains).toEqual(["acme.io", "acme2.io"]);
    expect(sso.scope).toBe("openid email profile");
  });

  it("defaults the provider name and accepts a custom scope", () => {
    const sso = parseSSOUrl("https://id:secret@login.example.com/realms/acme?scope=openid%20email");
    expect(sso.name).toBe("SSO");
    expect(sso.domains).toEqual([]);
    expect(sso.scope).toBe("openid email");
  });

  it("requires credentials without echoing the secret", () => {
    expect(() => parseSSOUrl("https://acme.okta.com")).toThrow(/needs credentials/);
    expect(() => parseSSOUrl("https://id@acme.okta.com")).toThrow(/needs credentials/);
  });

  it("requires https except on localhost", () => {
    expect(() => parseSSOUrl("http://id:topsecret@acme.okta.com")).toThrow(/must use https/);
    expect(() => parseSSOUrl("http://id:topsecret@acme.okta.com")).not.toThrow(/topsecret/);
    expect(parseSSOUrl("http://id:secret@localhost:8080/realms/dev").issuer.href).toBe("http://localhost:8080/realms/dev");
  });
});

describe("parseAuthSettings", () => {
  it("defaults to password without an SSO URL", () => {
    expect(parseAuthSettings({ mode: undefined, ssoUrl: undefined, publicUrl: undefined })).toEqual({
      mode: "password",
      sso: null,
      publicUrl: null,
    });
  });

  it("infers sso when only the SSO URL is set", () => {
    expect(parseAuthSettings({ mode: undefined, ssoUrl: SSO_URL, publicUrl: undefined }).mode).toBe("sso");
  });

  it("honours an explicit hybrid mode", () => {
    expect(parseAuthSettings({ mode: "hybrid", ssoUrl: SSO_URL, publicUrl: undefined }).mode).toBe("hybrid");
  });

  it("rejects contradictory or incomplete combinations", () => {
    expect(() => parseAuthSettings({ mode: "sso", ssoUrl: undefined, publicUrl: undefined })).toThrow(/LIZARD_SSO_URL is required/);
    expect(() => parseAuthSettings({ mode: "hybrid", ssoUrl: undefined, publicUrl: undefined })).toThrow(/LIZARD_SSO_URL is required/);
    expect(() => parseAuthSettings({ mode: "password", ssoUrl: SSO_URL, publicUrl: undefined })).toThrow(/remove one of them/);
  });

  it("normalises the public URL to its origin", () => {
    const settings = parseAuthSettings({ mode: undefined, ssoUrl: SSO_URL, publicUrl: "https://lizard.acme.io/some/path" });
    expect(settings.publicUrl?.origin).toBe("https://lizard.acme.io");
    expect(() => parseAuthSettings({ mode: undefined, ssoUrl: undefined, publicUrl: "ftp://x" })).toThrow(/http\(s\)/);
  });
});

describe("safeReturnPath", () => {
  it("keeps same-origin paths", () => {
    expect(safeReturnPath("/dashboards/1?tab=x#top")).toBe("/dashboards/1?tab=x#top");
    expect(safeReturnPath("/a/../b")).toBe("/b");
  });

  it("rejects anything that resolves off-site", () => {
    for (const raw of ["//evil.com", "/\\evil.com", "/\t/evil.com/x", "/\n/evil.com", "https://evil.com", "evil.com", "", null]) {
      expect(safeReturnPath(raw)).toBe("/");
    }
  });

  it("never returns to the login page or an API route", () => {
    expect(safeReturnPath("/login?redirect=/x")).toBe("/");
    expect(safeReturnPath("/api/auth/sso/start")).toBe("/");
  });
});

describe("env.oneOf", () => {
  const MODES = ["password", "sso", "hybrid"] as const;

  it("returns the matching option case-insensitively, or the fallback when unset", () => {
    process.env.TEST_ONE_OF = " Hybrid ";
    expect(env.oneOf("TEST_ONE_OF", MODES)).toBe("hybrid");
    delete process.env.TEST_ONE_OF;
    expect(env.oneOf("TEST_ONE_OF", MODES)).toBeUndefined();
    expect(env.oneOf("TEST_ONE_OF", MODES, "password")).toBe("password");
  });

  it("throws on a value outside the options", () => {
    process.env.TEST_ONE_OF = "saml";
    expect(() => env.oneOf("TEST_ONE_OF", MODES)).toThrow('TEST_ONE_OF must be one of password, sso, hybrid (got "saml")');
    delete process.env.TEST_ONE_OF;
  });
});

describe("parseRoleClaim", () => {
  it("maps admin and team:role values", () => {
    expect(parseRoleClaim(["admin", "finance:reader", "Ops:editor", "growth"])).toEqual(
      new Map([
        ["admin", "manager"],
        ["finance", "reader"],
        ["Ops", "editor"],
        ["growth", "reader"],
      ]),
    );
  });

  it("matches team names and roles exactly as written", () => {
    expect(parseRoleClaim(["Ops", "ops:editor"])).toEqual(
      new Map([
        ["Ops", "reader"],
        ["ops", "editor"],
      ]),
    );
    expect(parseRoleClaim(["finance:Editor"])).toEqual(new Map([["finance:Editor", "reader"]]));
  });

  it("keeps the highest role per team", () => {
    expect(parseRoleClaim(["finance:reader", "finance:manager", "finance:editor"]).get("finance")).toBe("manager");
  });

  it("only treats a known role suffix as a role", () => {
    expect(parseRoleClaim(["ops:eu", "ops:eu:editor"])).toEqual(new Map([["ops:eu", "editor"]]));
  });

  it("gives admin full access regardless of suffix", () => {
    expect(parseRoleClaim(["admin:reader"]).get("admin")).toBe("manager");
  });

  it("accepts a single string and ignores junk", () => {
    expect(parseRoleClaim("Data Team:editor")).toEqual(new Map([["Data Team", "editor"]]));
    expect(parseRoleClaim([1, null, "", "  ", ":reader"]).size).toBe(0);
    expect(parseRoleClaim(undefined).size).toBe(0);
  });
});
