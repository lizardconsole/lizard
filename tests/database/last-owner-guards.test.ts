import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";
import { createAdmin } from "../support/admin-user";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("last-owner");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");

describe("last manager and last admin guards", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("lets only one of two concurrent manager departures through", async () => {
    const a = await auth.createUser({ email: "mgr-a@corp.com", password: "pw12345678" });
    const b = await auth.createUser({ email: "mgr-b@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "Guarded" }, a.id, [a.id, b.id]);

    const results = await Promise.allSettled([auth.removeTeamMember(team.id, a.id), auth.removeTeamMember(team.id, b.id)]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await auth.countTeamManagers(team.id)).toBe(1);
  });

  it("refuses to demote the only manager and allows it once another exists", async () => {
    const a = await auth.createUser({ email: "solo@corp.com", password: "pw12345678" });
    const b = await auth.createUser({ email: "backup@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "Solo" }, a.id);

    await expect(auth.setTeamMemberRole(team.id, a.id, "editor")).rejects.toThrow(/at least one manager/);
    await auth.addTeamMember(team.id, b.id, "manager");
    await auth.setTeamMemberRole(team.id, a.id, "editor");
    expect(await auth.countTeamManagers(team.id)).toBe(1);
  });

  it("lets only one of two admins disable each other concurrently", async () => {
    const a = await createAdmin({ email: "admin-a@corp.com", password: "pw12345678" });
    const b = await createAdmin({ email: "admin-b@corp.com", password: "pw12345678" });
    const disable = { name: undefined, disabled: true, password: undefined };

    const results = await Promise.allSettled([auth.updateUser(a.id, disable), auth.updateUser(b.id, disable)]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const admins = (await auth.listUsers()).filter((u) => u.isAdmin && !u.disabled);
    expect(admins).toHaveLength(1);
  });

  it("keeps the admin team: no removing or deleting the last admin, no renaming or deleting the team", async () => {
    const [last] = (await auth.listUsers()).filter((u) => u.isAdmin && !u.disabled);
    const teamId = (await auth.listTeams()).find((t) => t.name === auth.ADMIN_TEAM)!.id;

    await expect(auth.removeTeamMember(teamId, last!.id)).rejects.toThrow(/last admin/);
    await expect(auth.deleteUser(last!.id)).rejects.toThrow(/last admin/);
    await expect(auth.updateTeam(teamId, { name: "admins", label: undefined, tags: undefined })).rejects.toThrow(/cannot be renamed/);
    await expect(auth.deleteTeam(teamId)).rejects.toThrow(/cannot be deleted/);
    expect((await auth.getUserById(last!.id))?.isAdmin).toBe(true);
  });
});
