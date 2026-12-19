import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";
import { createAdmin } from "../support/admin-user";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("env-admin");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");
const { statement } = await import("@/lib/metadata/statement");
const { ensureEnvAdmin } = await import("@/lib/metadata/admin");

async function sessionCount(userId: string): Promise<number> {
  return (await statement("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").get<{ n: number }>(userId))?.n ?? 0;
}

describe("admin account from LIZARD_ADMIN_PASSWORD", () => {
  beforeAll(async () => {
    await store.initMetadataDb();
    await createAdmin({ email: "someone@corp.com", password: "pw12345678" });
  });

  it("creates the account even when other users exist", async () => {
    expect(await ensureEnvAdmin("Admin@Lizard.Local", "first-password")).toBe("created");
    const admin = (await auth.getUserByEmail("admin@lizard.local"))!;
    expect(admin.isAdmin).toBe(true);
    expect(auth.verifyPassword("first-password", admin.passwordHash)).toBe(true);
  });

  it("does nothing, and keeps sessions, when the password already matches", async () => {
    const admin = (await auth.getUserByEmail("admin@lizard.local"))!;
    await auth.createSession(admin.id, "password");
    expect(await ensureEnvAdmin("admin@lizard.local", "first-password")).toBe("unchanged");
    expect(await sessionCount(admin.id)).toBe(1);
  });

  it("resets a changed password and signs the account out", async () => {
    const admin = (await auth.getUserByEmail("admin@lizard.local"))!;
    expect(await ensureEnvAdmin("admin@lizard.local", "new-password")).toBe("reset");
    const updated = (await auth.getUserByEmail("admin@lizard.local"))!;
    expect(auth.verifyPassword("new-password", updated.passwordHash)).toBe(true);
    expect(auth.verifyPassword("first-password", updated.passwordHash)).toBe(false);
    expect(await sessionCount(admin.id)).toBe(0);
  });

  it("re-enables and re-promotes the account without touching a matching password", async () => {
    const admin = (await auth.getUserByEmail("admin@lizard.local"))!;
    await statement("DELETE FROM team_members WHERE user_id = ?").run(admin.id);
    await statement("UPDATE users SET disabled = 1 WHERE id = ?").run(admin.id);
    await auth.createSession(admin.id, "password");
    expect(await ensureEnvAdmin("admin@lizard.local", "new-password")).toBe("reset");
    const updated = (await auth.getUserByEmail("admin@lizard.local"))!;
    expect(updated.isAdmin).toBe(true);
    expect(updated.disabled).toBe(false);
    expect(await sessionCount(admin.id)).toBe(1);
  });

  it("recreates the account after it was deleted", async () => {
    const admin = (await auth.getUserByEmail("admin@lizard.local"))!;
    await auth.deleteUser(admin.id);
    expect(await ensureEnvAdmin("admin@lizard.local", "new-password")).toBe("created");
    expect(await auth.getUserByEmail("admin@lizard.local")).not.toBeNull();
  });
});
