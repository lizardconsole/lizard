import { describe, it, expect, beforeAll } from "vitest";
import type { SSOClaims, SSOErrorDetails } from "@/lib/auth/sso";
import type { TeamRoleSummary } from "@/lib/auth/store";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("sso_sign_in");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");
const { signInWithSSO, SSOError } = await import("@/lib/auth/sso");

const ISSUER = "https://idp.example.com";
const NO_DOMAINS = { domains: [] };

function claims(overrides: Partial<SSOClaims>): SSOClaims {
  return {
    issuer: ISSUER,
    subject: "sub-default",
    email: "default@acme.io",
    emailVerified: true,
    name: "Default User",
    roles: ["finance:reader"],
    ...overrides,
  };
}

async function teamListOf(userId: string): Promise<TeamRoleSummary[]> {
  return (await auth.listTeamsWithRoleForUsers([userId])).get(userId) ?? [];
}

async function teamsOf(userId: string): Promise<Record<string, string>> {
  return Object.fromEntries((await teamListOf(userId)).map((t) => [t.name, t.role]));
}

beforeAll(async () => {
  await store.initMetadataDb();
  const owner = await auth.createUser({ email: "owner@acme.io", password: "password123" });
  await auth.createTeam({ name: "finance" }, owner.id, []);
  await auth.createTeam({ name: "Ops" }, owner.id, []);
});

describe("signInWithSSO", () => {
  it("creates an SSO user without a usable password and syncs roles", async () => {
    const user = await signInWithSSO(
      claims({ subject: "sub-new", email: "New@Acme.io", roles: ["finance:editor", "Ops:reader", "Ops", "Ops:owner", "ops:manager"] }),
      NO_DOMAINS,
    );
    expect(user.email).toBe("new@acme.io");
    expect(user.sso).toBe(true);
    expect(user.name).toBe("Default User");
    expect(await auth.getUserPasswordHash(user.id)).toBe("");
    expect(auth.verifyPassword("", "")).toBe(false);
    expect(await teamsOf(user.id)).toEqual({ finance: "editor", Ops: "reader" });
  });

  it("overwrites teams and roles at every sign-in", async () => {
    const first = await signInWithSSO(
      claims({ subject: "sub-sync", email: "sync@acme.io", roles: ["finance:manager", "Ops:editor"] }),
      NO_DOMAINS,
    );
    const ops = (await teamListOf(first.id)).find((t) => t.name === "Ops")!;
    await auth.setTeamMemberRole(ops.id, first.id, "manager");
    expect(await teamsOf(first.id)).toEqual({ finance: "manager", Ops: "manager" });
    const again = await signInWithSSO(claims({ subject: "sub-sync", email: "sync@acme.io", roles: ["Ops:reader"] }), NO_DOMAINS);
    expect(again.id).toBe(first.id);
    expect(await teamsOf(again.id)).toEqual({ Ops: "reader" });
  });

  it("makes admin from the admin role and removes it when the role goes away", async () => {
    await auth
      .createUser({ email: "keeper@acme.io", password: "password123" })
      .then((u) => auth.addToTeam(u.id, auth.ADMIN_TEAM, "manager"));
    const admin = await signInWithSSO(claims({ subject: "sub-admin", email: "boss@acme.io", roles: ["admin"] }), NO_DOMAINS);
    expect(admin.isAdmin).toBe(true);
    const demoted = await signInWithSSO(claims({ subject: "sub-admin", email: "boss@acme.io", roles: ["finance:reader"] }), NO_DOMAINS);
    expect(demoted.isAdmin).toBe(false);
  });

  it("links an existing password account with the same email", async () => {
    const existing = await auth.createUser({ email: "linked@acme.io", password: "password123" });
    const user = await signInWithSSO(claims({ subject: "sub-linked", email: "linked@acme.io" }), NO_DOMAINS);
    expect(user.id).toBe(existing.id);
    expect(user.sso).toBe(true);
    expect((await auth.getUserByIdentity({ issuer: ISSUER, subject: "sub-linked" }))?.id).toBe(existing.id);
    expect(user.hasPassword).toBe(true);
  });

  it("links an existing account only when the email is verified", async () => {
    const victim = await auth.createUser({ email: "victim@acme.io", password: "password123" });
    await expect(
      signInWithSSO(claims({ subject: "sub-attacker", email: "victim@acme.io", emailVerified: undefined }), NO_DOMAINS),
    ).rejects.toThrow(/must mark the email as verified/);
    expect(await auth.getUserByIdentity({ issuer: ISSUER, subject: "sub-attacker" })).toBeNull();
    expect((await auth.getUserById(victim.id))?.sso).toBe(false);
  });

  it("never links a second identity from the same provider to one account", async () => {
    await signInWithSSO(claims({ subject: "sub-first", email: "shared@acme.io" }), NO_DOMAINS);
    await expect(signInWithSSO(claims({ subject: "sub-second", email: "shared@acme.io" }), NO_DOMAINS)).rejects.toThrow(
      /already linked to a different/,
    );
  });

  it("creates a new account when the provider omits email_verified", async () => {
    const user = await signInWithSSO(claims({ subject: "sub-entra", email: "entra@acme.io", emailVerified: undefined }), NO_DOMAINS);
    expect(user.sso).toBe(true);
    expect(user.hasPassword).toBe(false);
  });

  it("returns the same account when two first sign-ins race", async () => {
    const both = await Promise.all([
      signInWithSSO(claims({ subject: "sub-race", email: "race@acme.io" }), NO_DOMAINS),
      signInWithSSO(claims({ subject: "sub-race", email: "race@acme.io" }), NO_DOMAINS),
    ]);
    expect(both[0].id).toBe(both[1].id);
  });

  it("rejects unverified emails, other domains, missing roles and disabled users", async () => {
    await expect(signInWithSSO(claims({ subject: "x1", emailVerified: false }), NO_DOMAINS)).rejects.toThrow(/isn't verified/);
    await expect(signInWithSSO(claims({ subject: "x2", email: undefined }), NO_DOMAINS)).rejects.toThrow(/didn't share an email/);
    await expect(signInWithSSO(claims({ subject: "x3", email: "eve@evil.io" }), { domains: ["acme.io"] })).rejects.toThrow(
      /domain isn't allowed/,
    );
    await expect(signInWithSSO(claims({ subject: "x4", roles: [] }), NO_DOMAINS)).rejects.toThrow(/don't have access/);
    await expect(signInWithSSO(claims({ subject: "x5", roles: ["ghost-team:editor"] }), NO_DOMAINS)).rejects.toBeInstanceOf(SSOError);
    expect(await auth.getUserByIdentity({ issuer: ISSUER, subject: "x5" })).toBeNull();
    await expect(signInWithSSO(claims({ subject: "x6", roles: ["finance", "finance:owner"] }), NO_DOMAINS)).rejects.toThrow(
      /don't have access/,
    );
    expect(await auth.getUserByIdentity({ issuer: ISSUER, subject: "x6" })).toBeNull();

    const user = await signInWithSSO(claims({ subject: "sub-disabled", email: "gone@acme.io" }), NO_DOMAINS);
    await auth.updateUser(user.id, { name: undefined, disabled: true, password: undefined });
    await expect(signInWithSSO(claims({ subject: "sub-disabled", email: "gone@acme.io" }), NO_DOMAINS)).rejects.toThrow(/disabled/);
  });

  it("says why sign-in was refused, for the server log", async () => {
    async function refusal(...args: Parameters<typeof signInWithSSO>): Promise<SSOErrorDetails> {
      const error = await signInWithSSO(...args).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(SSOError);
      return (error as InstanceType<typeof SSOError>).details;
    }

    expect(await refusal(claims({ subject: "y1", roles: ["ghost-team:editor", "nonsense"] }), NO_DOMAINS)).toMatchObject({
      cause: expect.stringMatching(/teams in the roles claim exist in Lizard/),
      roles: ["ghost-team:editor", "nonsense"],
      unknownTeams: ["ghost-team"],
      invalidRoles: ["nonsense"],
    });

    expect(await refusal(claims({ subject: "y2", roles: undefined }), NO_DOMAINS)).toMatchObject({
      cause: expect.stringMatching(/no roles claim/),
      roles: "missing",
    });
    expect(await refusal(claims({ subject: "y3", email: "eve@evil.io" }), { domains: ["acme.io"] })).toMatchObject({
      emailDomain: "evil.io",
      allowedDomains: ["acme.io"],
    });
  });

  it("removes admin when the provider drops the admin role", async () => {
    const admin = await signInWithSSO(claims({ subject: "sub-last", email: "last@acme.io", roles: ["admin"] }), NO_DOMAINS);
    expect(admin.isAdmin).toBe(true);
    const demoted = await signInWithSSO(claims({ subject: "sub-last", email: "last@acme.io", roles: ["finance:reader"] }), NO_DOMAINS);
    expect(demoted.isAdmin).toBe(false);
    expect(await teamsOf(demoted.id)).toEqual({ finance: "reader" });
  });

  it("removes every team and signs the user out when all roles are removed", async () => {
    const user = await signInWithSSO(
      claims({ subject: "sub-revoked", email: "revoked@acme.io", roles: ["finance:editor", "Ops:reader"] }),
      NO_DOMAINS,
    );
    const { token } = await auth.createSession(user.id, "sso");
    await expect(signInWithSSO(claims({ subject: "sub-revoked", email: "revoked@acme.io", roles: [] }), NO_DOMAINS)).rejects.toThrow(
      /don't have access/,
    );
    expect(await teamsOf(user.id)).toEqual({});
    expect(await auth.getSessionUser(token)).toBeNull();
  });

  it("keeps teams but signs the user out when the roles claim is missing", async () => {
    const user = await signInWithSSO(
      claims({ subject: "sub-misconfig", email: "misconfig@acme.io", roles: ["finance:editor"] }),
      NO_DOMAINS,
    );
    const { token } = await auth.createSession(user.id, "sso");
    await expect(
      signInWithSSO(claims({ subject: "sub-misconfig", email: "misconfig@acme.io", roles: undefined }), NO_DOMAINS),
    ).rejects.toThrow(/don't have access/);
    expect(await teamsOf(user.id)).toEqual({ finance: "editor" });
    expect(await auth.getSessionUser(token)).toBeNull();
  });
});
