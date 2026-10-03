import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("last-owner");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");

describe("last manager and last admin guards", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("lets only one of two concurrent manager departures through", async () => {
    const a = await auth.createUser({ email: "mgr-a@corp.com", password: "pw12345678", role: "user" });
    const b = await auth.createUser({ email: "mgr-b@corp.com", password: "pw12345678", role: "user" });
    const team = await auth.createTeam({ name: "Guarded" }, a.id, [a.id, b.id]);

    const results = await Promise.allSettled([auth.removeTeamMember(team.id, a.id), auth.removeTeamMember(team.id, b.id)]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await auth.countTeamManagers(team.id)).toBe(1);
  });

  it("refuses to demote the only manager and allows it once another exists", async () => {
    const a = await auth.createUser({ email: "solo@corp.com", password: "pw12345678", role: "user" });
    const b = await auth.createUser({ email: "backup@corp.com", password: "pw12345678", role: "user" });
    const team = await auth.createTeam({ name: "Solo" }, a.id);

    await expect(auth.setTeamMemberRole(team.id, a.id, "editor")).rejects.toThrow(/at least one manager/);
    await auth.addTeamMember(team.id, b.id, "manager");
    await auth.setTeamMemberRole(team.id, a.id, "editor");
    expect(await auth.countTeamManagers(team.id)).toBe(1);
  });

  it("lets only one of two admins demote each other concurrently", async () => {
    const a = await auth.createUser({ email: "admin-a@corp.com", password: "pw12345678", role: "admin" });
    const b = await auth.createUser({ email: "admin-b@corp.com", password: "pw12345678", role: "admin" });
    const demote = { name: undefined, role: "user" as const, disabled: undefined, password: undefined };

    const results = await Promise.allSettled([auth.updateUser(a.id, demote), auth.updateUser(b.id, demote)]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const admins = (await auth.listUsers()).filter((u) => u.role === "admin" && !u.disabled);
    expect(admins).toHaveLength(1);
  });
});
