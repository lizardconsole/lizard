import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BlockSpec, ConnectionInput } from "@/lib/types";
import { v7 } from "@/lib/uuid";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-teams-")), "meta.sqlite");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");
const session = await import("@/lib/auth/session");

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

function panelSpec(...connections: string[]): BlockSpec {
  return {
    title: connections.join(" + "),
    query: {
      target: connections.length > 1 ? "federated" : "single",
      connections,
      sql: "SELECT 1",
      dialect: "postgres",
    },
    view: { kind: "table", columns: null },
    linkTo: null,
    cacheSeconds: null,
  };
}

describe("teams", () => {
  beforeAll(() => store.initMetadataDb());

  it("creates, renames, and deletes a team", () => {
    const owner = auth.createUser({ email: "owner1@corp.com", password: "pw12345678", role: "user" });
    const t = auth.createTeam({ name: "Platform" }, owner.id);
    expect(auth.getTeamById(t.id)?.name).toBe("Platform");

    auth.updateTeam(t.id, { name: "Platform Eng", tags: undefined });
    expect(auth.getTeamById(t.id)?.name).toBe("Platform Eng");

    auth.deleteTeam(t.id);
    expect(auth.getTeamById(t.id)).toBeNull();
  });

  it("treats updating or deleting an unknown team as a no-op", () => {
    expect(auth.updateTeam("nope", { name: "x", tags: undefined })).toBeNull();
    expect(() => auth.deleteTeam("nope")).not.toThrow();
  });

  it("supports tags, same shape as connections/dashboards", () => {
    const owner = auth.createUser({ email: "owner2@corp.com", password: "pw12345678", role: "user" });
    const t = auth.createTeam({ name: "Growth", tags: ["revenue"] }, owner.id);
    expect(t.tags).toEqual(["revenue"]);
    auth.updateTeam(t.id, { name: undefined, tags: ["revenue", "on-call"] });
    expect(auth.getTeamById(t.id)?.tags).toEqual(["on-call", "revenue"]);
    expect(auth.listTeamTags()).toContain("on-call");
  });

  it("uses explicit managerIds instead of the creator when given", () => {
    const admin = auth.createUser({ email: "admin-creator@corp.com", password: "pw12345678", role: "admin" });
    const managerA = auth.createUser({ email: "managerA@corp.com", password: "pw12345678", role: "user" });
    const managerB = auth.createUser({ email: "managerB@corp.com", password: "pw12345678", role: "user" });
    const t = auth.createTeam({ name: "Explicit" }, admin.id, [managerA.id, managerB.id]);

    expect(auth.isTeamManager(t.id, managerA.id)).toBe(true);
    expect(auth.isTeamManager(t.id, managerB.id)).toBe(true);
    expect(auth.isTeamMember(t.id, admin.id)).toBe(false);
    expect(auth.countTeamManagers(t.id)).toBe(2);
  });

  it("auto-adds the creator as the team's first manager", () => {
    const owner = auth.createUser({ email: "creator@corp.com", password: "pw12345678", role: "user" });
    const t = auth.createTeam({ name: "Checkout" }, owner.id);
    expect(auth.isTeamManager(t.id, owner.id)).toBe(true);
    expect(auth.countTeamManagers(t.id)).toBe(1);
    const members = auth.listTeamMembers(t.id);
    expect(members).toHaveLength(1);
    expect(members[0]!.teamRole).toBe("manager");
  });

  it("manages membership, idempotently, defaulting new members to 'reader'", () => {
    const owner = auth.createUser({ email: "owner3@corp.com", password: "pw12345678", role: "user" });
    const team = auth.createTeam({ name: "Checkout2" }, owner.id);
    const user = auth.createUser({ email: "mem@corp.com", password: "pw12345678", role: "user" });

    expect(auth.isTeamMember(team.id, user.id)).toBe(false);
    auth.addTeamMember(team.id, user.id);
    auth.addTeamMember(team.id, user.id);
    expect(auth.isTeamMember(team.id, user.id)).toBe(true);
    expect(auth.isTeamManager(team.id, user.id)).toBe(false);
    expect(auth.listTeamMembers(team.id).find((m) => m.id === user.id)?.teamRole).toBe("reader");
    expect(
      auth
        .listTeamMembers(team.id)
        .map((u) => u.id)
        .sort(),
    ).toEqual([owner.id, user.id].sort());
    expect(auth.listTeamsForUser(user.id).map((t) => t.id)).toEqual([team.id]);

    auth.removeTeamMember(team.id, user.id);
    expect(auth.isTeamMember(team.id, user.id)).toBe(false);
  });

  it("promotes and demotes a member's role", () => {
    const owner = auth.createUser({ email: "owner4@corp.com", password: "pw12345678", role: "user" });
    const team = auth.createTeam({ name: "Data2" }, owner.id);
    const user = auth.createUser({ email: "promotee@corp.com", password: "pw12345678", role: "user" });
    auth.addTeamMember(team.id, user.id);

    expect(auth.countTeamManagers(team.id)).toBe(1);
    auth.setTeamMemberRole(team.id, user.id, "manager");
    expect(auth.isTeamManager(team.id, user.id)).toBe(true);
    expect(auth.countTeamManagers(team.id)).toBe(2);
    auth.setTeamMemberRole(team.id, user.id, "reader");
    expect(auth.isTeamManager(team.id, user.id)).toBe(false);
    expect(auth.countTeamManagers(team.id)).toBe(1);
  });

  it("only lists teams the user manages via listManagedTeams", () => {
    const manager = auth.createUser({ email: "onlymanager@corp.com", password: "pw12345678", role: "user" });
    const plainMember = auth.createUser({ email: "onlymember@corp.com", password: "pw12345678", role: "user" });
    const managed = auth.createTeam({ name: "Managed" }, manager.id);
    const unmanaged = auth.createTeam({ name: "Unmanaged" }, plainMember.id);
    auth.addTeamMember(unmanaged.id, manager.id);

    const managedByManager = auth.listManagedTeams(manager.id).map((t) => t.id);
    expect(managedByManager).toContain(managed.id);
    expect(managedByManager).not.toContain(unmanaged.id);
  });

  it("sets, upgrades, and revokes a team's connection grant, with the connection name embedded", () => {
    const owner = auth.createUser({ email: "owner5@corp.com", password: "pw12345678", role: "user" });
    const team = auth.createTeam({ name: "Data" }, owner.id);
    const conn = store.addConnection(connection("data_db"));

    expect(auth.listTeamGrants(team.id)).toEqual([]);
    auth.setTeamGrant(team.id, conn.id, "read");
    expect(auth.listTeamGrants(team.id)).toEqual([
      { connectionId: conn.id, connectionName: "data_db", access: "read" },
    ]);
    auth.setTeamGrant(team.id, conn.id, "write");
    expect(auth.listTeamGrants(team.id)).toEqual([
      { connectionId: conn.id, connectionName: "data_db", access: "write" },
    ]);
    auth.setTeamGrant(team.id, conn.id, null);
    expect(auth.listTeamGrants(team.id)).toEqual([]);
  });

  it("unions grants across every team a user belongs to", () => {
    const owner = auth.createUser({ email: "owner6@corp.com", password: "pw12345678", role: "user" });
    const teamA = auth.createTeam({ name: "A" }, owner.id);
    const teamB = auth.createTeam({ name: "B" }, owner.id);
    const connA = store.addConnection(connection("svc_a"));
    const connB = store.addConnection(connection("svc_b"));
    const user = auth.createUser({ email: "multi@corp.com", password: "pw12345678", role: "user" });
    auth.addTeamMember(teamA.id, user.id, "editor");
    auth.addTeamMember(teamB.id, user.id, "editor");
    auth.setTeamGrant(teamA.id, connA.id, "read");
    auth.setTeamGrant(teamB.id, connB.id, "write");

    const readable = auth.readableConnectionIds(user);
    expect(readable).not.toBe("all");
    expect([...(readable as Set<string>)].sort()).toEqual([connA.id, connB.id].sort());
    expect(auth.canRead(user, connA.id)).toBe(true);
    expect(auth.canWrite(user, connA.id)).toBe(false);
    expect(auth.canWrite(user, connB.id)).toBe(true);
  });

  it("gives a user on no team an empty set, never 'all'", () => {
    const user = auth.createUser({ email: "lonely@corp.com", password: "pw12345678", role: "user" });
    const readable = auth.readableConnectionIds(user);
    expect(readable).not.toBe("all");
    expect((readable as Set<string>).size).toBe(0);
    const conn = store.addConnection(connection("untouched_db"));
    expect(auth.canRead(user, conn.id)).toBe(false);
    expect(auth.canWrite(user, conn.id)).toBe(false);
  });

  it("always gives an admin 'all', regardless of team state", () => {
    const admin = auth.createUser({ email: "admin@corp.com", password: "pw12345678", role: "admin" });
    expect(auth.readableConnectionIds(admin)).toBe("all");
    const conn = store.addConnection(connection("admin_probe_db"));
    expect(auth.canRead(admin, conn.id)).toBe(true);
    expect(auth.canWrite(admin, conn.id)).toBe(true);
  });

  it("a reader can never write, even with a write grant — role is a second, independent gate", () => {
    const owner = auth.createUser({ email: "owner7@corp.com", password: "pw12345678", role: "user" });
    const team = auth.createTeam({ name: "ReadersOnly" }, owner.id);
    const conn = store.addConnection(connection("reader_probe_db"));
    const reader = auth.createUser({ email: "reader@corp.com", password: "pw12345678", role: "user" });
    auth.addTeamMember(team.id, reader.id, "reader");
    auth.setTeamGrant(team.id, conn.id, "write");
    expect(auth.canRead(reader, conn.id)).toBe(true);
    expect(auth.canWrite(reader, conn.id)).toBe(false);
  });

  it("deleteTeam cascades: grant, membership, and dashboard shares are all removed", () => {
    const owner = auth.createUser({ email: "owner8@corp.com", password: "pw12345678", role: "user" });
    const team = auth.createTeam({ name: "Doomed" }, owner.id);
    const conn = store.addConnection(connection("doomed_db"));
    const user = auth.createUser({ email: "doomed@corp.com", password: "pw12345678", role: "user" });
    auth.addTeamMember(team.id, user.id);
    auth.setTeamGrant(team.id, conn.id, "read");
    const dashboard = store.addDashboard({ name: "Doomed dash", ownerId: user.id, shared: false, teamIds: [team.id] });

    expect(auth.canRead(user, conn.id)).toBe(true);
    expect(store.getDashboard(dashboard.id)?.teamIds).toEqual([team.id]);

    auth.deleteTeam(team.id);

    expect(auth.canRead(user, conn.id)).toBe(false);
    expect(auth.listTeamMembers(team.id)).toEqual([]);
    expect(auth.listTeamGrants(team.id)).toEqual([]);
    const after = store.getDashboard(dashboard.id);
    expect(after).not.toBeNull();
    expect(after!.teamIds).toEqual([]);
    expect(after!.shared).toBe(false);
  });

  it("deleteUser cascades team membership", () => {
    const creator = auth.createUser({ email: "creator2@corp.com", password: "pw12345678", role: "user" });
    const team = auth.createTeam({ name: "Ephemeral" }, creator.id);
    const user = auth.createUser({ email: "ephemeral@corp.com", password: "pw12345678", role: "user" });
    auth.addTeamMember(team.id, user.id);
    expect(auth.listTeamMembers(team.id)).toHaveLength(2);

    auth.deleteUser(user.id);
    expect(auth.listTeamMembers(team.id).map((m) => m.id)).toEqual([creator.id]);
  });

  it("deleteConnection cleans up any team grants pointing at it", () => {
    const owner = auth.createUser({ email: "owner9@corp.com", password: "pw12345678", role: "user" });
    const team = auth.createTeam({ name: "ConnCleanup" }, owner.id);
    const conn = store.addConnection(connection("to_be_deleted_db"));
    auth.setTeamGrant(team.id, conn.id, "read");
    expect(auth.listTeamGrants(team.id)).toHaveLength(1);

    store.deleteConnection(conn.id);
    expect(auth.listTeamGrants(team.id)).toEqual([]);
  });
});

describe("dashboards: team visibility", () => {
  beforeAll(() => store.initMetadataDb());

  it("a dashboard shared with two teams is visible to a member of either", () => {
    const owner = auth.createUser({ email: "owner@corp.com", password: "pw12345678", role: "user" });
    const teamA = auth.createTeam({ name: "VisA" }, owner.id);
    const teamB = auth.createTeam({ name: "VisB" }, owner.id);
    const memberA = auth.createUser({ email: "membera@corp.com", password: "pw12345678", role: "user" });
    const memberB = auth.createUser({ email: "memberb@corp.com", password: "pw12345678", role: "user" });
    const outsider = auth.createUser({ email: "outsider@corp.com", password: "pw12345678", role: "user" });
    auth.addTeamMember(teamA.id, memberA.id);
    auth.addTeamMember(teamB.id, memberB.id);

    const dash = store.addDashboard({
      name: "Federated revenue",
      ownerId: owner.id,
      shared: false,
      teamIds: [teamA.id, teamB.id],
    });

    for (const viewer of [memberA, memberB]) {
      const page = store.listDashboards({ userId: viewer.id });
      expect(page.rows.map((d) => d.id)).toContain(dash.id);
    }
    const outsiderPage = store.listDashboards({ userId: outsider.id });
    expect(outsiderPage.rows.map((d) => d.id)).not.toContain(dash.id);
  });

  it("hides a shared dashboard whose every panel queries a connection the viewer cannot read", () => {
    const owner = auth.createUser({ email: "panel-owner@corp.com", password: "pw12345678", role: "user" });
    const insider = auth.createUser({ email: "panel-insider@corp.com", password: "pw12345678", role: "user" });
    const outsider = auth.createUser({ email: "panel-outsider@corp.com", password: "pw12345678", role: "user" });
    const granted = auth.createTeam({ name: "PanelGranted" }, owner.id);
    const ungranted = auth.createTeam({ name: "PanelUngranted" }, owner.id);
    auth.addTeamMember(granted.id, insider.id);
    auth.addTeamMember(ungranted.id, outsider.id);

    const conn = store.addConnection(connection("billing_db"));
    auth.setTeamGrant(granted.id, conn.id, "read");

    const dash = store.addDashboard({ name: "Billing", ownerId: owner.id, shared: true });
    store.addPanel(v7(), dash.id, panelSpec("billing_db"));

    expect(store.listDashboards({ userId: insider.id }).rows.map((d) => d.id)).toContain(dash.id);
    expect(store.listDashboards({ userId: outsider.id }).rows.map((d) => d.id)).not.toContain(dash.id);
    expect(store.listDashboards({ userId: owner.id }).rows.map((d) => d.id)).toContain(dash.id);
    expect(store.listDashboards({ userId: outsider.id, isAdmin: true }).rows.map((d) => d.id)).toContain(dash.id);
  });

  it("keeps a panel-less dashboard visible — there is nothing to be denied yet", () => {
    const owner = auth.createUser({ email: "empty-owner@corp.com", password: "pw12345678", role: "user" });
    const viewer = auth.createUser({ email: "empty-viewer@corp.com", password: "pw12345678", role: "user" });
    const dash = store.addDashboard({ name: "Blank slate", ownerId: owner.id, shared: true });
    expect(store.listDashboards({ userId: viewer.id }).rows.map((d) => d.id)).toContain(dash.id);
  });

  it("shows a dashboard when at least one of its panels is readable", () => {
    const owner = auth.createUser({ email: "mixed-owner@corp.com", password: "pw12345678", role: "user" });
    const viewer = auth.createUser({ email: "mixed-viewer@corp.com", password: "pw12345678", role: "user" });
    const team = auth.createTeam({ name: "MixedTeam" }, owner.id);
    auth.addTeamMember(team.id, viewer.id);
    const readable = store.addConnection(connection("mixed_readable"));
    store.addConnection(connection("mixed_secret"));
    auth.setTeamGrant(team.id, readable.id, "read");

    const dash = store.addDashboard({ name: "Mixed", ownerId: owner.id, shared: true });
    store.addPanel(v7(), dash.id, panelSpec("mixed_secret"));
    store.addPanel(v7(), dash.id, panelSpec("mixed_readable"));

    expect(store.listDashboards({ userId: viewer.id }).rows.map((d) => d.id)).toContain(dash.id);
  });

  it("hides a multi-connection panel unless every connection is readable", () => {
    const owner = auth.createUser({ email: "fed-owner@corp.com", password: "pw12345678", role: "user" });
    const viewer = auth.createUser({ email: "fed-viewer@corp.com", password: "pw12345678", role: "user" });
    const team = auth.createTeam({ name: "FedTeam" }, owner.id);
    auth.addTeamMember(team.id, viewer.id);
    const half = store.addConnection(connection("fed_half"));
    store.addConnection(connection("fed_other"));
    auth.setTeamGrant(team.id, half.id, "read");

    const dash = store.addDashboard({ name: "Federated", ownerId: owner.id, shared: true });
    store.addPanel(v7(), dash.id, panelSpec("fed_half", "fed_other"));

    expect(store.listDashboards({ userId: viewer.id }).rows.map((d) => d.id)).not.toContain(dash.id);
  });

  it("a dashboard with no team share and shared=false is invisible to a non-owner", () => {
    const owner = auth.createUser({ email: "solo-owner@corp.com", password: "pw12345678", role: "user" });
    const other = auth.createUser({ email: "solo-other@corp.com", password: "pw12345678", role: "user" });
    const dash = store.addDashboard({ name: "Solo private", ownerId: owner.id, shared: false });
    expect(store.listDashboards({ userId: other.id }).rows.map((d) => d.id)).not.toContain(dash.id);
    expect(store.listDashboards({ userId: owner.id }).rows.map((d) => d.id)).toContain(dash.id);
  });
});

describe("ownership integrity", () => {
  beforeAll(() => store.initMetadataDb());

  it("countOwnedResources reflects dashboards owned by a user", () => {
    const user = auth.createUser({ email: "owner-count@corp.com", password: "pw12345678", role: "user" });
    expect(store.countOwnedResources(user.id)).toEqual({ dashboards: 0, savedViews: 0 });
    store.addDashboard({ name: "Mine", ownerId: user.id, shared: false });
    expect(store.countOwnedResources(user.id)).toEqual({ dashboards: 1, savedViews: 0 });
  });
});

describe("grant delegation", () => {
  beforeAll(() => store.initMetadataDb());

  it("refuses to grant access the actor does not have", () => {
    const manager = auth.createUser({ email: "grant-mgr@corp.com", password: "pw12345678", role: "user" });
    const conn = store.addConnection(connection("grant-unreachable"));
    expect(() => session.assertGrantable(manager, conn.id, "read")).toThrow(/do not have yourself/);
    expect(() => session.assertGrantable(manager, conn.id, "write")).toThrow(/do not have yourself/);
  });

  it("refuses to escalate read access into a write grant", () => {
    const manager = auth.createUser({ email: "grant-reader@corp.com", password: "pw12345678", role: "user" });
    const conn = store.addConnection(connection("grant-readonly"));
    const team = auth.createTeam({ name: "readers" }, manager.id);
    auth.setTeamGrant(team.id, conn.id, "read");

    expect(() => session.assertGrantable(manager, conn.id, "read")).not.toThrow();
    expect(() => session.assertGrantable(manager, conn.id, "write")).toThrow(/do not have yourself/);
  });

  it("allows passing on access the actor holds, and always allows revoking", () => {
    const manager = auth.createUser({ email: "grant-writer@corp.com", password: "pw12345678", role: "user" });
    const conn = store.addConnection(connection("grant-writable"));
    const team = auth.createTeam({ name: "writers" }, manager.id);
    auth.setTeamGrant(team.id, conn.id, "write");

    expect(() => session.assertGrantable(manager, conn.id, "write")).not.toThrow();
    const stranger = auth.createUser({ email: "grant-revoker@corp.com", password: "pw12345678", role: "user" });
    expect(() => session.assertGrantable(stranger, conn.id, null)).not.toThrow();
  });

  it("leaves admins unconstrained", () => {
    const admin = auth.createUser({ email: "grant-admin@corp.com", password: "pw12345678", role: "admin" });
    const conn = store.addConnection(connection("grant-admin-target"));
    expect(() => session.assertGrantable(admin, conn.id, "write")).not.toThrow();
  });
});
