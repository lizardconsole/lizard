import { describe, it, expect, beforeAll } from "vitest";
import type { SsoClaims } from "@/lib/auth/sso";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("sso_sign_in");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");
const { signInWithSso, SsoError } = await import("@/lib/auth/sso");

const ISSUER = "https://idp.example.com";
const NO_DOMAINS = { domains: [] };

function claims(overrides: Partial<SsoClaims>): SsoClaims {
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

async function teamsOf(userId: string): Promise<Record<string, string>> {
  return Object.fromEntries((await auth.listTeamsWithRoleForUser(userId)).map((t) => [t.name, t.role]));
}

beforeAll(async () => {
  await store.initMetadataDb();
  const owner = await auth.createUser({ email: "owner@acme.io", password: "password123" });
  await auth.createTeam({ name: "finance" }, owner.id, []);
  await auth.createTeam({ name: "Ops" }, owner.id, []);
});

describe("signInWithSso", () => {
  it("creates an SSO user without a usable password and syncs roles", async () => {
    const user = await signInWithSso(claims({ subject: "sub-new", email: "New@Acme.io", roles: ["finance:editor", "ops"] }), NO_DOMAINS);
    expect(user.email).toBe("new@acme.io");
    expect(user.sso).toBe(true);
    expect(user.name).toBe("Default User");
    expect(await auth.getUserPasswordHash(user.id)).toBe("");
    expect(auth.verifyPassword("", "")).toBe(false);
    expect(await teamsOf(user.id)).toEqual({ finance: "editor", Ops: "reader" });
  });

  it("overwrites teams and roles at every sign-in", async () => {
    const first = await signInWithSso(
      claims({ subject: "sub-sync", email: "sync@acme.io", roles: ["finance:manager", "ops:editor"] }),
      NO_DOMAINS,
    );
    const ops = (await auth.listTeamsWithRoleForUser(first.id)).find((t) => t.name === "Ops")!;
    await auth.setTeamMemberRole(ops.id, first.id, "manager");
    expect(await teamsOf(first.id)).toEqual({ finance: "manager", Ops: "manager" });
    const again = await signInWithSso(claims({ subject: "sub-sync", email: "sync@acme.io", roles: ["ops:reader"] }), NO_DOMAINS);
    expect(again.id).toBe(first.id);
    expect(await teamsOf(again.id)).toEqual({ Ops: "reader" });
  });

  it("makes admin from the admin role and removes it when the role goes away", async () => {
    await auth
      .createUser({ email: "keeper@acme.io", password: "password123" })
      .then((u) => auth.addToTeam(u.id, auth.ADMIN_TEAM, "manager"));
    const admin = await signInWithSso(claims({ subject: "sub-admin", email: "boss@acme.io", roles: ["admin"] }), NO_DOMAINS);
    expect(admin.isAdmin).toBe(true);
    const demoted = await signInWithSso(claims({ subject: "sub-admin", email: "boss@acme.io", roles: ["finance"] }), NO_DOMAINS);
    expect(demoted.isAdmin).toBe(false);
  });

  it("links an existing password account with the same email", async () => {
    const existing = await auth.createUser({ email: "linked@acme.io", password: "password123" });
    const user = await signInWithSso(claims({ subject: "sub-linked", email: "linked@acme.io" }), NO_DOMAINS);
    expect(user.id).toBe(existing.id);
    expect(user.sso).toBe(true);
    expect((await auth.getUserByIdentity({ issuer: ISSUER, subject: "sub-linked" }))?.id).toBe(existing.id);
    expect(user.hasPassword).toBe(true);
  });

  it("links an existing account only when the email is verified", async () => {
    const victim = await auth.createUser({ email: "victim@acme.io", password: "password123" });
    await expect(
      signInWithSso(claims({ subject: "sub-attacker", email: "victim@acme.io", emailVerified: undefined }), NO_DOMAINS),
    ).rejects.toThrow(/must mark the email as verified/);
    expect(await auth.getUserByIdentity({ issuer: ISSUER, subject: "sub-attacker" })).toBeNull();
    expect((await auth.getUserById(victim.id))?.sso).toBe(false);
  });

  it("never links a second identity from the same provider to one account", async () => {
    await signInWithSso(claims({ subject: "sub-first", email: "shared@acme.io" }), NO_DOMAINS);
    await expect(signInWithSso(claims({ subject: "sub-second", email: "shared@acme.io" }), NO_DOMAINS)).rejects.toThrow(
      /already linked to a different/,
    );
  });

  it("creates a new account when the provider omits email_verified", async () => {
    const user = await signInWithSso(claims({ subject: "sub-entra", email: "entra@acme.io", emailVerified: undefined }), NO_DOMAINS);
    expect(user.sso).toBe(true);
    expect(user.hasPassword).toBe(false);
  });

  it("returns the same account when two first sign-ins race", async () => {
    const both = await Promise.all([
      signInWithSso(claims({ subject: "sub-race", email: "race@acme.io" }), NO_DOMAINS),
      signInWithSso(claims({ subject: "sub-race", email: "race@acme.io" }), NO_DOMAINS),
    ]);
    expect(both[0].id).toBe(both[1].id);
  });

  it("rejects unverified emails, other domains, missing roles and disabled users", async () => {
    await expect(signInWithSso(claims({ subject: "x1", emailVerified: false }), NO_DOMAINS)).rejects.toThrow(/isn't verified/);
    await expect(signInWithSso(claims({ subject: "x2", email: undefined }), NO_DOMAINS)).rejects.toThrow(/didn't share an email/);
    await expect(signInWithSso(claims({ subject: "x3", email: "eve@evil.io" }), { domains: ["acme.io"] })).rejects.toThrow(
      /domain isn't allowed/,
    );
    await expect(signInWithSso(claims({ subject: "x4", roles: [] }), NO_DOMAINS)).rejects.toThrow(/don't have access/);
    await expect(signInWithSso(claims({ subject: "x5", roles: ["ghost-team:editor"] }), NO_DOMAINS)).rejects.toBeInstanceOf(SsoError);
    expect(await auth.getUserByIdentity({ issuer: ISSUER, subject: "x5" })).toBeNull();

    const user = await signInWithSso(claims({ subject: "sub-disabled", email: "gone@acme.io" }), NO_DOMAINS);
    await auth.updateUser(user.id, { name: undefined, disabled: true, password: undefined });
    await expect(signInWithSso(claims({ subject: "sub-disabled", email: "gone@acme.io" }), NO_DOMAINS)).rejects.toThrow(/disabled/);
  });

  it("never removes the last admin through sync", async () => {
    const solo = await import("@/lib/metadata/db");
    await solo.statement(`DELETE FROM team_members WHERE team_id = (SELECT id FROM teams WHERE name = '${auth.ADMIN_TEAM}')`).run();
    const admin = await signInWithSso(claims({ subject: "sub-last", email: "last@acme.io", roles: ["admin"] }), NO_DOMAINS);
    expect(admin.isAdmin).toBe(true);
    const still = await signInWithSso(claims({ subject: "sub-last", email: "last@acme.io", roles: ["finance"] }), NO_DOMAINS);
    expect(still.isAdmin).toBe(true);
    expect(await teamsOf(still.id)).toMatchObject({ finance: "reader", admin: "manager" });
  });
});
