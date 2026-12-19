import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("session-ttl");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");

describe("session TTL", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("expires password sessions after 30 days by default", async () => {
    delete process.env.LIZARD_PASSWORD_SESSION_TTL_DAYS;
    const user = await auth.createUser({ email: "ttl-default@corp.com", password: "pw12345678" });
    const before = Date.now();
    const session = await auth.createSession(user.id, "password");
    expect(session.maxAgeSeconds).toBe(30 * 86400);
    expect(new Date(session.expiresAt!).getTime()).toBeGreaterThanOrEqual(before + 30 * 86400_000);
    expect(new Date(session.expiresAt!).getTime()).toBeLessThan(before + 30 * 86400_000 + 5_000);
    expect(await auth.getSessionUser(session.token)).not.toBeNull();
  });

  it("expires SSO sessions after 1 day by default", async () => {
    delete process.env.LIZARD_SSO_SESSION_TTL_DAYS;
    const user = await auth.createUser({ email: "ttl-sso@corp.com", password: "pw12345678" });
    const before = Date.now();
    const session = await auth.createSession(user.id, "sso");
    expect(session.maxAgeSeconds).toBe(86400);
    expect(new Date(session.expiresAt!).getTime()).toBeGreaterThanOrEqual(before + 86400_000);
    expect(new Date(session.expiresAt!).getTime()).toBeLessThan(before + 86400_000 + 5_000);
  });

  it("honours per-method TTL envs", async () => {
    process.env.LIZARD_PASSWORD_SESSION_TTL_DAYS = "2";
    process.env.LIZARD_SSO_SESSION_TTL_DAYS = "3";
    try {
      const user = await auth.createUser({ email: "ttl-env@corp.com", password: "pw12345678" });
      const passwordSession = await auth.createSession(user.id, "password");
      const ssoSession = await auth.createSession(user.id, "sso");
      expect(passwordSession.maxAgeSeconds).toBe(2 * 86400);
      expect(ssoSession.maxAgeSeconds).toBe(3 * 86400);
    } finally {
      delete process.env.LIZARD_PASSWORD_SESSION_TTL_DAYS;
      delete process.env.LIZARD_SSO_SESSION_TTL_DAYS;
    }
  });

  it("accepts long TTLs and rejects zero", async () => {
    const user = await auth.createUser({ email: "ttl-year@corp.com", password: "pw12345678" });
    process.env.LIZARD_PASSWORD_SESSION_TTL_DAYS = "365";
    try {
      const session = await auth.createSession(user.id, "password");
      expect(session.maxAgeSeconds).toBe(365 * 86400);
      expect(new Date(session.expiresAt).getUTCFullYear()).toBe(new Date(Date.now() + 365 * 86400_000).getUTCFullYear());
    } finally {
      delete process.env.LIZARD_PASSWORD_SESSION_TTL_DAYS;
    }
    process.env.LIZARD_PASSWORD_SESSION_TTL_DAYS = "0";
    try {
      await expect(auth.createSession(user.id, "password")).rejects.toThrow(/at least 1/);
    } finally {
      delete process.env.LIZARD_PASSWORD_SESSION_TTL_DAYS;
    }
  });

  it("rejects an expired session", async () => {
    const user = await auth.createUser({ email: "ttl-expired@corp.com", password: "pw12345678" });
    const session = await auth.createSession(user.id, "password");
    await store.statement("UPDATE sessions SET expires_at = ? WHERE token = ?").run("2000-01-01T00:00:00.000Z", session.token);
    expect(await auth.getSessionUser(session.token)).toBeNull();
  });
});
