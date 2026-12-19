import { describe, it, expect } from "vitest";
import { DEFAULT_SESSION_TTL_DAYS, parseAuthSettings, parseSSOUrl } from "@/config/auth";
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

describe("session TTL defaults", () => {
  it("varies by sign-in method", () => {
    expect(DEFAULT_SESSION_TTL_DAYS).toEqual({ password: 30, sso: 1 });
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
  const MODES = new Set(["password", "sso", "hybrid"] as const);

  it("returns the matching option, or the fallback when unset", () => {
    process.env.TEST_ONE_OF = "hybrid";
    expect(env.oneOf("TEST_ONE_OF", MODES)).toBe("hybrid");
    process.env.TEST_ONE_OF = " hybrid";
    expect(() => env.oneOf("TEST_ONE_OF", MODES)).toThrow('(got " hybrid")');
    delete process.env.TEST_ONE_OF;
    expect(env.oneOf("TEST_ONE_OF", MODES)).toBeUndefined();
    expect(env.oneOf("TEST_ONE_OF", MODES, "password")).toBe("password");
  });

  it("throws on a value outside the options, including a different case", () => {
    process.env.TEST_ONE_OF = "saml";
    expect(() => env.oneOf("TEST_ONE_OF", MODES)).toThrow('TEST_ONE_OF must be one of password, sso, hybrid (got "saml")');
    process.env.TEST_ONE_OF = "Hybrid";
    expect(() => env.oneOf("TEST_ONE_OF", MODES)).toThrow('(got "Hybrid")');
    delete process.env.TEST_ONE_OF;
  });
});

describe("env", () => {
  it("uses the fallback only when the setting is missing, and returns the value as written", () => {
    delete process.env.TEST_EMPTY;
    expect(env("TEST_EMPTY", "fallback")).toBe("fallback");
    process.env.TEST_EMPTY = "  value  ";
    expect(env("TEST_EMPTY", "fallback")).toBe("  value  ");
    process.env.TEST_EMPTY = "";
    expect(env("TEST_EMPTY", "fallback")).toBe("");
    delete process.env.TEST_EMPTY;
  });

  it("rejects an empty value where a number, switch or choice is expected", () => {
    process.env.TEST_EMPTY = "";
    expect(() => env.int("TEST_EMPTY", 5)).toThrow('TEST_EMPTY must be a whole number (got "")');
    expect(() => env.number("TEST_EMPTY", 5)).toThrow('TEST_EMPTY must be a number (got "")');
    expect(() => env.bool("TEST_EMPTY")).toThrow('TEST_EMPTY must be true, false, 1 or 0 (got "")');
    expect(() => env.oneOf("TEST_EMPTY", new Set(["a", "b"]))).toThrow('(got "")');
    delete process.env.TEST_EMPTY;
  });

  it("accepts numbers only as plainly written, without spaces", () => {
    process.env.TEST_NUM = "1500";
    expect(env.int("TEST_NUM", 0)).toBe(1500);
    process.env.TEST_NUM = "0.2";
    expect(env.number("TEST_NUM", 0)).toBe(0.2);
    for (const bad of [" 1500", "1500 ", "01500", "1e3", "+5"]) {
      process.env.TEST_NUM = bad;
      expect(() => env.int("TEST_NUM", 0)).toThrow(`TEST_NUM must be a whole number (got "${bad}")`);
    }
    delete process.env.TEST_NUM;
  });
});

describe("env.array", () => {
  it("splits on commas exactly as written", () => {
    process.env.TEST_LIST = "import,export";
    expect(env.array("TEST_LIST", [])).toEqual(["import", "export"]);
    process.env.TEST_LIST = "import, export";
    expect(env.array("TEST_LIST", [])).toEqual(["import", " export"]);
    delete process.env.TEST_LIST;
    expect(env.array("TEST_LIST", ["x"])).toEqual(["x"]);
  });

  it("keeps empty items as written", () => {
    process.env.TEST_LIST = "import,,export";
    expect(env.array("TEST_LIST", [])).toEqual(["import", "", "export"]);
    process.env.TEST_LIST = "";
    expect(env.array("TEST_LIST", ["x"])).toEqual([""]);
    expect(() => env.array.oneOf("TEST_LIST", new Set(["import"]), [])).toThrow('(got "")');
    delete process.env.TEST_LIST;
  });

  it("checks items against the choices with array.oneOf", () => {
    process.env.TEST_LIST = "import, export";
    expect(() => env.array.oneOf("TEST_LIST", new Set(["import", "export"]), [])).toThrow(
      'TEST_LIST may only list import, export (got " export")',
    );
    delete process.env.TEST_LIST;
  });
});

describe("env.str.lower", () => {
  it("returns a lowercase value, or the fallback when unset", () => {
    process.env.TEST_LOWER = "lizard_tz";
    expect(env.str.lower("TEST_LOWER", "x")).toBe("lizard_tz");
    delete process.env.TEST_LOWER;
    expect(env.str.lower("TEST_LOWER", "x")).toBe("x");
  });

  it("throws when the value has uppercase letters", () => {
    process.env.TEST_LOWER = "Admin@Lizard.local";
    expect(() => env.str.lower("TEST_LOWER", "x")).toThrow('TEST_LOWER must be lowercase (got "Admin@Lizard.local")');
    delete process.env.TEST_LOWER;
  });
});

describe("env.bool", () => {
  it("reads true, false, 1 and 0, and throws on anything else", () => {
    process.env.TEST_BOOL = "true";
    expect(env.bool("TEST_BOOL")).toBe(true);
    process.env.TEST_BOOL = "0";
    expect(env.bool("TEST_BOOL", true)).toBe(false);
    process.env.TEST_BOOL = "yes";
    expect(() => env.bool("TEST_BOOL")).toThrow('TEST_BOOL must be true, false, 1 or 0 (got "yes")');
    delete process.env.TEST_BOOL;
    expect(env.bool("TEST_BOOL", true)).toBe(true);
  });
});

describe("parseRoleClaim", () => {
  it("maps admin and team:role values", () => {
    expect(parseRoleClaim(["admin", "finance:reader", "Ops:editor"])).toEqual({
      teams: new Map([
        ["admin", "manager"],
        ["finance", "reader"],
        ["Ops", "editor"],
      ]),
      invalid: [],
    });
  });

  it("rejects a team without a role and a team with an unknown role", () => {
    expect(parseRoleClaim(["growth", "finance:Editor", "ops:owner", "finance:reader"])).toEqual({
      teams: new Map([["finance", "reader"]]),
      invalid: ["growth", "finance:Editor", "ops:owner"],
    });
  });

  it("matches team names exactly as written", () => {
    expect(parseRoleClaim(["Ops:reader", "ops:editor"]).teams).toEqual(
      new Map([
        ["Ops", "reader"],
        ["ops", "editor"],
      ]),
    );
  });

  it("keeps the highest role per team", () => {
    expect(parseRoleClaim(["finance:reader", "finance:manager", "finance:editor"]).teams.get("finance")).toBe("manager");
  });

  it("allows colons inside team names when the last part is a role", () => {
    expect(parseRoleClaim(["ops:eu", "ops:eu:editor"])).toEqual({ teams: new Map([["ops:eu", "editor"]]), invalid: ["ops:eu"] });
  });

  it("gives admin full access, with or without a valid role", () => {
    expect(parseRoleClaim(["admin:reader"]).teams.get("admin")).toBe("manager");
    expect(parseRoleClaim(["admin:owner"])).toEqual({ teams: new Map(), invalid: ["admin:owner"] });
  });

  it("accepts a single string and ignores junk", () => {
    expect(parseRoleClaim("Data Team:editor").teams).toEqual(new Map([["Data Team", "editor"]]));
    expect(parseRoleClaim([1, null, "", "  ", ":reader"])).toEqual({ teams: new Map(), invalid: [":reader"] });
    expect(parseRoleClaim(undefined).teams.size).toBe(0);
  });
});
