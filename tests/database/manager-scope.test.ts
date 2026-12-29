import { describe, it, expect, beforeAll, vi } from "vitest";
import type { ConnectionInput } from "@/lib/types";
import { testMetadataUrl } from "../support/metadata-url";
import { createAdmin } from "../support/admin-user";

const sessionCookie = vi.hoisted(() => ({ token: "" }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: () => (sessionCookie.token ? { value: sessionCookie.token } : undefined),
  }),
}));

process.env.LIZARD_METADATA_URL = await testMetadataUrl("manager-scope");
process.env.LIZARD_AUDIT_PRUNE_EVERY_N_WRITES = "0";
process.env.LIZARD_AUDIT_BATCH_SIZE = "50";
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const audit = await import("@/lib/metadata/audit");
const auth = await import("@/lib/auth/store");
const { permission } = await import("@/lib/auth/permission");

async function signInAs(userId: string): Promise<void> {
  sessionCookie.token = (await auth.createSession(userId, "password")).token;
}

function connection(name: string): ConnectionInput {
  return {
    name,
    engine: "postgres",
    host: "localhost",
    port: 5432,
    database: "d",
    readUser: "u",
    readPassword: "p",
    writeUser: null,
    writePassword: null,
    ssl: false,
    allowedSchemas: null,
    options: null,
    disabled: false,
  };
}

describe("manager scope", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("covers only connections granted to teams the user manages", async () => {
    const managed = await store.addConnection(connection("managed_db"));
    const readOnly = await store.addConnection(connection("member_db"));
    const manager = await auth.createUser({ email: "scope-manager@corp.com", password: "pw12345678" });
    const managedTeam = await auth.createTeam({ name: "Managed team" }, manager.id);
    const otherOwner = await auth.createUser({ email: "scope-owner@corp.com", password: "pw12345678" });
    const memberTeam = await auth.createTeam({ name: "Member team" }, otherOwner.id);
    await auth.addTeamMember(memberTeam.id, manager.id, "editor");
    await auth.setTeamGrant(managedTeam.id, managed.id, "read");
    await auth.setTeamGrant(memberTeam.id, readOnly.id, "write");

    const ids = await permission.managed(manager);
    expect(ids).not.toBe("all");
    expect([...(ids as Set<string>)]).toEqual([managed.id]);

    const admin = await createAdmin({ email: "scope-admin@corp.com", password: "pw12345678" });
    expect(await permission.managed(admin)).toBe("all");
  });

  it("lets only an admin or a manager of the connection run the doctor, not an editor with write access", async () => {
    const conn = await store.addConnection(connection("doctor_db"));
    const owner = await auth.createUser({ email: "doc-owner@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "Doctor team" }, owner.id);
    await auth.setTeamGrant(team.id, conn.id, "write");
    const editor = await auth.createUser({ email: "doc-editor@corp.com", password: "pw12345678" });
    await auth.addTeamMember(team.id, editor.id, "editor");

    await signInAs(owner.id);
    await expect(permission.manage(conn.id)).resolves.toMatchObject({ id: owner.id });
    await signInAs(editor.id);
    await expect(permission.metadata(conn.id)).resolves.toMatchObject({ id: editor.id });
    await expect(permission.manage(conn.id)).rejects.toThrow(/manager of a team/);
  });

  it("lets a manager look up only users who share one of their teams", async () => {
    const lead = await auth.createUser({ email: "view-lead@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "View team" }, lead.id);
    const member = await auth.createUser({ email: "view-member@corp.com", password: "pw12345678" });
    const stranger = await auth.createUser({ email: "view-stranger@corp.com", password: "pw12345678" });
    await auth.addTeamMember(team.id, member.id, "reader");

    expect(await permission.can.view(lead, member.id)).toBe(true);
    expect(await permission.can.view(lead, stranger.id)).toBe(false);
    expect(await permission.can.view(member, lead.id)).toBe(false);
    expect(await permission.can.view(stranger, stranger.id)).toBe(true);
  });

  it("lists for a manager only users in teams they manage, with only those teams shown", async () => {
    const lead = await auth.createUser({ email: "list-lead@corp.com", password: "pw12345678" });
    const led = await auth.createTeam({ name: "List led" }, lead.id);
    const otherOwner = await auth.createUser({ email: "list-owner@corp.com", password: "pw12345678" });
    const joined = await auth.createTeam({ name: "List joined" }, otherOwner.id);
    await auth.addTeamMember(joined.id, lead.id, "editor");
    const member = await auth.createUser({ email: "list-member@corp.com", password: "pw12345678" });
    await auth.addTeamMember(led.id, member.id, "reader");
    await auth.addTeamMember(joined.id, member.id, "reader");
    const peer = await auth.createUser({ email: "list-peer@corp.com", password: "pw12345678" });
    await auth.addTeamMember(joined.id, peer.id, "reader");

    const page = { q: "list-", teamId: undefined, teamRole: undefined, managerUserId: lead.id, limit: 50, offset: 0 };
    const { rows, total } = await auth.listUsersPage(page);
    expect(rows.map((u) => u.email).sort()).toEqual(["list-lead@corp.com", "list-member@corp.com"]);
    expect(total).toBe(2);

    expect((await auth.listUsersPage({ ...page, teamId: joined.id })).rows).toEqual([]);
    expect((await auth.listUsersPage({ ...page, teamRole: "reader" })).rows.map((u) => u.email)).toEqual(["list-member@corp.com"]);
    expect((await auth.listUsersPage({ ...page, managerUserId: undefined })).total).toBe(4);

    const teams = await auth.listTeamsWithRoleForUsers([member.id], { managerUserId: lead.id });
    expect(teams.get(member.id)!.map((t) => t.id)).toEqual([led.id]);
    expect((await auth.listTeamsWithRoleForUsers([member.id])).get(member.id)).toHaveLength(2);
  });

  it("shows a manager only audit rows on their connections, not everything their team members did", async () => {
    await store.statement("DELETE FROM audit_log").run();
    audit.logAudit({ actor: "u-member", action: "query", sql: "on-managed", connections: ["c-managed"] });
    audit.logAudit({ actor: "u-member", action: "query", sql: "elsewhere", connections: ["c-other"] });
    audit.logAudit({ actor: "u-member", action: "login", sql: "no-connection", connections: [] });

    const rows = await audit.listAudit(50, 0, { scope: { connectionIds: ["c-managed"] } });
    expect(rows.map((r) => r.sql)).toEqual(["on-managed"]);
    expect(await audit.listAudit(50, 0, { scope: { connectionIds: [] } })).toEqual([]);
  });
});
