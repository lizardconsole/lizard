import { describe, it, expect, beforeAll, vi } from "vitest";
import type { BlockSpec, ConnectionInput, SavedView } from "@/lib/types";
import { v7 } from "@/lib/uuid";
import { testMetadataUrl } from "../support/metadata-url";
import { createAdmin } from "../support/admin-user";

const sessionCookie = vi.hoisted(() => ({ token: "" }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (sessionCookie.token ? { value: sessionCookie.token } : undefined),
  }),
}));

process.env.LIZARD_METADATA_URL = await testMetadataUrl("teams");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const dashboard = await import("@/lib/metadata/dashboard");
const views = await import("@/lib/metadata/views");
const auth = await import("@/lib/auth/store");
const { permission, hasTeamRole } = await import("@/lib/auth/permission");
const {
  assertCanReadPanels,
  assertDashboardEditAccess,
  assertDashboardManageAccess,
  canAccessDashboard,
  dashboardPermissionChecker,
  lockedPanelIds,
} = await import("@/lib/auth/session");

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

function panelSpec(connectionCount: number): BlockSpec {
  return {
    query: { target: connectionCount > 1 ? "federated" : "single", sql: "SELECT 1", dialect: "postgres" },
    view: { kind: "table" },
  };
}

function panel(...connectionIds: string[]) {
  return { id: v7(), title: "Panel", connections: connectionIds, spec: panelSpec(connectionIds.length), x: 0, y: 0, w: 6, h: 8 };
}

describe("teams", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("creates, renames, and deletes a team", async () => {
    const owner = await auth.createUser({ email: "owner1@corp.com", password: "pw12345678" });
    const t = await auth.createTeam({ name: "Platform" }, owner.id);
    expect((await auth.getTeamById(t.id))?.name).toBe("Platform");

    await auth.updateTeam(t.id, { name: "Platform Eng", label: undefined, tags: undefined });
    expect((await auth.getTeamById(t.id))?.name).toBe("Platform Eng");

    await auth.deleteTeam(t.id);
    expect(await auth.getTeamById(t.id)).toBeNull();
  });

  it("copies the name into the label when none is given, and searches both", async () => {
    const owner = await auth.createUser({ email: "owner-label@corp.com", password: "pw12345678" });
    const t = await auth.createTeam({ name: "data-platform" }, owner.id);
    expect(t.label).toBe("data-platform");

    await auth.updateTeam(t.id, { name: undefined, label: "Data Platform", tags: undefined });
    expect(await auth.getTeamById(t.id)).toMatchObject({ name: "data-platform", label: "Data Platform" });
    expect((await auth.searchTeams("Data Plat")).map((x) => x.id)).toContain(t.id);
    expect(await auth.searchTeams("Data Plat", { managerUserId: "someone-else" })).toEqual([]);
    expect((await auth.searchTeams("data-plat")).map((x) => x.id)).toContain(t.id);

    await auth.updateTeam(t.id, { name: "platform", label: undefined, tags: undefined });
    expect(await auth.getTeamById(t.id)).toMatchObject({ name: "platform", label: "Data Platform" });
  });

  it("treats updating or deleting an unknown team as a no-op", async () => {
    expect(await auth.updateTeam("nope", { name: "x", label: undefined, tags: undefined })).toBeNull();
    await expect(auth.deleteTeam("nope")).resolves.not.toThrow();
  });

  it("supports tags, same shape as connections/dashboards", async () => {
    const owner = await auth.createUser({ email: "owner2@corp.com", password: "pw12345678" });
    const t = await auth.createTeam({ name: "Growth", tags: ["revenue"] }, owner.id);
    expect(t.tags).toEqual(["revenue"]);
    await auth.updateTeam(t.id, { name: undefined, label: undefined, tags: ["revenue", "on-call"] });
    expect((await auth.getTeamById(t.id))?.tags).toEqual(["on-call", "revenue"]);
    expect(await auth.listTeamTags()).toContain("on-call");
  });

  it("uses explicit managerIds instead of the creator when given", async () => {
    const admin = await createAdmin({ email: "admin-creator@corp.com", password: "pw12345678" });
    const managerA = await auth.createUser({ email: "managerA@corp.com", password: "pw12345678" });
    const managerB = await auth.createUser({ email: "managerB@corp.com", password: "pw12345678" });
    const t = await auth.createTeam({ name: "Explicit" }, admin.id, [managerA.id, managerB.id]);

    expect(await auth.isTeamManager(t.id, managerA.id)).toBe(true);
    expect(await auth.isTeamManager(t.id, managerB.id)).toBe(true);
    expect(await auth.isTeamMember(t.id, admin.id)).toBe(false);
    expect(await auth.countTeamManagers(t.id)).toBe(2);
  });

  it("auto-adds the creator as the team's first manager", async () => {
    const owner = await auth.createUser({ email: "creator@corp.com", password: "pw12345678" });
    const t = await auth.createTeam({ name: "Checkout" }, owner.id);
    expect(await auth.isTeamManager(t.id, owner.id)).toBe(true);
    expect(await auth.countTeamManagers(t.id)).toBe(1);
    const members = await auth.listTeamMembers(t.id);
    expect(members).toHaveLength(1);
    expect(members[0]!.teamRole).toBe("manager");
  });

  it("manages membership, idempotently, defaulting new members to 'reader'", async () => {
    const owner = await auth.createUser({ email: "owner3@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "Checkout2" }, owner.id);
    const user = await auth.createUser({ email: "mem@corp.com", password: "pw12345678" });

    expect(await auth.isTeamMember(team.id, user.id)).toBe(false);
    await auth.addTeamMember(team.id, user.id);
    await auth.addTeamMember(team.id, user.id);
    expect(await auth.isTeamMember(team.id, user.id)).toBe(true);
    expect(await auth.isTeamManager(team.id, user.id)).toBe(false);
    expect((await auth.listTeamMembers(team.id)).find((m) => m.id === user.id)?.teamRole).toBe("reader");
    expect((await auth.listTeamMembers(team.id)).map((u) => u.id).sort()).toEqual([owner.id, user.id].sort());
    expect((await auth.listTeamsForUser(user.id)).map((t) => t.id)).toEqual([team.id]);

    await auth.removeTeamMember(team.id, user.id);
    expect(await auth.isTeamMember(team.id, user.id)).toBe(false);
  });

  it("promotes and demotes a member's role", async () => {
    const owner = await auth.createUser({ email: "owner4@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "Data2" }, owner.id);
    const user = await auth.createUser({ email: "promotee@corp.com", password: "pw12345678" });
    await auth.addTeamMember(team.id, user.id);

    expect(await auth.countTeamManagers(team.id)).toBe(1);
    await auth.setTeamMemberRole(team.id, user.id, "manager");
    expect(await auth.isTeamManager(team.id, user.id)).toBe(true);
    expect(await auth.countTeamManagers(team.id)).toBe(2);
    await auth.setTeamMemberRole(team.id, user.id, "reader");
    expect(await auth.isTeamManager(team.id, user.id)).toBe(false);
    expect(await auth.countTeamManagers(team.id)).toBe(1);
  });

  it("only lists teams the user manages via listManagedTeams", async () => {
    const manager = await auth.createUser({ email: "onlymanager@corp.com", password: "pw12345678" });
    const plainMember = await auth.createUser({ email: "onlymember@corp.com", password: "pw12345678" });
    const managed = await auth.createTeam({ name: "Managed" }, manager.id);
    const unmanaged = await auth.createTeam({ name: "Unmanaged" }, plainMember.id);
    await auth.addTeamMember(unmanaged.id, manager.id);

    const managedByManager = (await auth.listManagedTeams(manager.id)).map((t) => t.id);
    expect(managedByManager).toContain(managed.id);
    expect(managedByManager).not.toContain(unmanaged.id);
  });

  it("sets, upgrades, and revokes a team's connection grant, with the connection name embedded", async () => {
    const owner = await auth.createUser({ email: "owner5@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "Data" }, owner.id);
    const conn = await store.addConnection(connection("data_db"));

    expect(await auth.listTeamGrants(team.id)).toEqual([]);
    await auth.setTeamGrant(team.id, conn.id, "read");
    expect(await auth.listTeamGrants(team.id)).toEqual([{ connectionId: conn.id, connectionName: "data_db", access: "read" }]);
    await auth.setTeamGrant(team.id, conn.id, "write");
    expect(await auth.listTeamGrants(team.id)).toEqual([{ connectionId: conn.id, connectionName: "data_db", access: "write" }]);
    await auth.setTeamGrant(team.id, conn.id, null);
    expect(await auth.listTeamGrants(team.id)).toEqual([]);
  });

  it("unions grants across every team a user belongs to", async () => {
    const owner = await auth.createUser({ email: "owner6@corp.com", password: "pw12345678" });
    const teamA = await auth.createTeam({ name: "A" }, owner.id);
    const teamB = await auth.createTeam({ name: "B" }, owner.id);
    const connA = await store.addConnection(connection("svc_a"));
    const connB = await store.addConnection(connection("svc_b"));
    const user = await auth.createUser({ email: "multi@corp.com", password: "pw12345678" });
    await auth.addTeamMember(teamA.id, user.id, "editor");
    await auth.addTeamMember(teamB.id, user.id, "editor");
    await auth.setTeamGrant(teamA.id, connA.id, "read");
    await auth.setTeamGrant(teamB.id, connB.id, "write");

    const readable = await auth.readableConnectionIds(user);
    expect(readable).not.toBe("all");
    expect([...(readable as Set<string>)].sort()).toEqual([connA.id, connB.id].sort());
    expect(await permission.can.read(user, connA.id)).toBe(true);
    expect(await permission.can.write(user, connA.id)).toBe(false);
    expect(await permission.can.write(user, connB.id)).toBe(true);
  });

  it("gives a user on no team an empty set, never 'all'", async () => {
    const user = await auth.createUser({ email: "lonely@corp.com", password: "pw12345678" });
    const readable = await auth.readableConnectionIds(user);
    expect(readable).not.toBe("all");
    expect((readable as Set<string>).size).toBe(0);
    const conn = await store.addConnection(connection("untouched_db"));
    expect(await permission.can.read(user, conn.id)).toBe(false);
    expect(await permission.can.write(user, conn.id)).toBe(false);
  });

  it("always gives an admin 'all', regardless of team state", async () => {
    const admin = await createAdmin({ email: "admin@corp.com", password: "pw12345678" });
    expect(await auth.readableConnectionIds(admin)).toBe("all");
    const conn = await store.addConnection(connection("admin_probe_db"));
    expect(await permission.can.read(admin, conn.id)).toBe(true);
    expect(await permission.can.write(admin, conn.id)).toBe(true);
  });

  it("a reader can never write, even with a write grant — role is a second, independent gate", async () => {
    const owner = await auth.createUser({ email: "owner7@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "ReadersOnly" }, owner.id);
    const conn = await store.addConnection(connection("reader_probe_db"));
    const reader = await auth.createUser({ email: "reader@corp.com", password: "pw12345678" });
    await auth.addTeamMember(team.id, reader.id, "reader");
    await auth.setTeamGrant(team.id, conn.id, "write");
    expect(await permission.can.read(reader, conn.id)).toBe(true);
    expect(await permission.can.write(reader, conn.id)).toBe(false);
  });

  it("deleteTeam cascades grants and membership", async () => {
    const owner = await auth.createUser({ email: "owner8@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "Doomed" }, owner.id);
    const conn = await store.addConnection(connection("doomed_db"));
    const user = await auth.createUser({ email: "doomed@corp.com", password: "pw12345678" });
    await auth.addTeamMember(team.id, user.id);
    await auth.setTeamGrant(team.id, conn.id, "read");

    expect(await permission.can.read(user, conn.id)).toBe(true);

    await auth.deleteTeam(team.id);

    expect(await permission.can.read(user, conn.id)).toBe(false);
    expect(await auth.listTeamMembers(team.id)).toEqual([]);
    expect(await auth.listTeamGrants(team.id)).toEqual([]);
  });

  it("deleteUser cascades team membership", async () => {
    const creator = await auth.createUser({ email: "creator2@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "Ephemeral" }, creator.id);
    const user = await auth.createUser({ email: "ephemeral@corp.com", password: "pw12345678" });
    await auth.addTeamMember(team.id, user.id);
    expect(await auth.listTeamMembers(team.id)).toHaveLength(2);

    await auth.deleteUser(user.id);
    expect((await auth.listTeamMembers(team.id)).map((m) => m.id)).toEqual([creator.id]);
  });

  it("deleteConnection cleans up any team grants pointing at it", async () => {
    const owner = await auth.createUser({ email: "owner9@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "ConnCleanup" }, owner.id);
    const conn = await store.addConnection(connection("to_be_deleted_db"));
    await auth.setTeamGrant(team.id, conn.id, "read");
    expect(await auth.listTeamGrants(team.id)).toHaveLength(1);

    await store.deleteConnection(conn.id);
    expect(await auth.listTeamGrants(team.id)).toEqual([]);
  });
});

describe("dashboards: visibility", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("hides a private dashboard even from someone who can read all its connections", async () => {
    const owner = await auth.createUser({ email: "owner@corp.com", password: "pw12345678" });
    const reader = await auth.createUser({ email: "private-reader@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "PrivateReaders" }, owner.id);
    await auth.addTeamMember(team.id, reader.id);
    const conn = await store.addConnection(connection("private_db"));
    await auth.setTeamGrant(team.id, conn.id, "read");

    const dash = await dashboard.addDashboard({ name: "Draft", ownerId: owner.id, shared: false, panels: [panel(conn.id)] });

    expect((await dashboard.listDashboards({ userId: reader.id })).rows.map((d) => d.id)).not.toContain(dash.id);
    expect((await dashboard.listDashboards({ userId: owner.id })).rows.map((d) => d.id)).toContain(dash.id);
    expect((await dashboard.listDashboards({ userId: reader.id, isAdmin: true })).rows.map((d) => d.id)).toContain(dash.id);
  });

  it("filters dashboards by creator and lists only creators of dashboards the user can see", async () => {
    const alice = await auth.createUser({ email: "alice-creator@corp.com", password: "pw12345678", name: "Alice" });
    const bob = await auth.createUser({ email: "bob-creator@corp.com", password: "pw12345678", name: "Bob" });
    const viewer = await auth.createUser({ email: "creator-viewer@corp.com", password: "pw12345678" });
    const shared = await dashboard.addDashboard({ name: "Alice shared", ownerId: alice.id, shared: true, panels: [] });
    const hidden = await dashboard.addDashboard({ name: "Bob private", ownerId: bob.id, shared: false, panels: [] });

    const aliceOnly = await dashboard.listDashboards({ userId: viewer.id, ownerId: alice.id });
    expect(aliceOnly.rows.map((d) => d.id)).toContain(shared.id);
    expect(aliceOnly.rows.every((d) => d.ownerId === alice.id)).toBe(true);
    expect((await dashboard.listDashboards({ userId: viewer.id, ownerId: bob.id })).rows.map((d) => d.id)).not.toContain(hidden.id);

    const owners = (await dashboard.listDashboardOwnersFor(viewer)).map((o) => o.id);
    expect(owners).toContain(alice.id);
    expect(owners).not.toContain(bob.id);
  });

  it("refuses panel changes when the caller can't read every panel involved", async () => {
    const owner = await auth.createUser({ email: "partial-owner@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "PartialReaders" }, owner.id);
    const readable = await store.addConnection(connection("partial_readable_db"));
    const unreadable = await store.addConnection(connection("partial_hidden_db"));
    await auth.setTeamGrant(team.id, readable.id, "read");
    const visible = panel(readable.id);
    const hidden = panel(unreadable.id);
    await dashboard.addDashboard({ name: "Partial", ownerId: owner.id, shared: true, panels: [visible, hidden] });

    await expect(assertCanReadPanels(owner, [visible])).resolves.toBeUndefined();
    await expect(assertCanReadPanels(owner, [visible, hidden])).rejects.toThrow("panels on connections you can't read");
  });

  it("lets editors of its teams edit, but only managers, the owner and admins delete or change its audience", async () => {
    const owner = await auth.createUser({ email: "edit-owner@corp.com", password: "pw12345678" });
    const editor = await auth.createUser({ email: "edit-editor@corp.com", password: "pw12345678" });
    const manager = await auth.createUser({ email: "edit-manager@corp.com", password: "pw12345678" });
    const reader = await auth.createUser({ email: "edit-reader@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "EditTeam" }, owner.id);
    await auth.addTeamMember(team.id, editor.id, "editor");
    await auth.addTeamMember(team.id, manager.id, "manager");
    await auth.addTeamMember(team.id, reader.id, "reader");
    const dash = await dashboard.addDashboard({ name: "Team board", ownerId: owner.id, teams: [team.id] });
    const permissions = async (user: typeof owner) => (await dashboardPermissionChecker(user))(dash);

    expect(await permissions(owner)).toEqual({ canEdit: true, canManage: true });
    expect(await permissions(manager)).toEqual({ canEdit: true, canManage: true });
    expect(await permissions({ ...reader, isAdmin: true })).toEqual({ canEdit: true, canManage: true });
    expect(await permissions(editor)).toEqual({ canEdit: true, canManage: false });
    expect(await permissions(reader)).toEqual({ canEdit: false, canManage: false });

    await expect(assertDashboardEditAccess(editor, dash)).resolves.toBeUndefined();
    await expect(assertDashboardEditAccess(reader, dash)).rejects.toThrow(/editors of the dashboard's teams/);
    await expect(assertDashboardManageAccess(editor, dash, "delete it")).rejects.toThrow(/managers of the dashboard's teams.*delete it/);
    await expect(assertDashboardManageAccess(manager, dash, "delete it")).resolves.toBeUndefined();

    const publicDash = await dashboard.addDashboard({ name: "Public board", ownerId: owner.id, shared: true });
    expect((await dashboardPermissionChecker(editor))(publicDash)).toEqual({ canEdit: false, canManage: false });
  });

  it("refuses a save made from an older version", async () => {
    const owner = await auth.createUser({ email: "stale-owner@corp.com", password: "pw12345678", name: "Stale Owner" });
    const dash = await dashboard.addDashboard({ name: "Racy board", ownerId: owner.id, panels: [] });
    const base = (await dashboard.latestDashboardVersion(dash.id))?.id ?? null;

    await dashboard.saveDashboardContent(dash.id, { name: "First save", panels: [], baseVersionId: base }, owner.id);
    await expect(
      dashboard.saveDashboardContent(dash.id, { name: "Second save", panels: [], baseVersionId: base }, owner.id),
    ).rejects.toThrow(/saved by Stale Owner while you were editing/);
    expect((await dashboard.getDashboard(dash.id))?.name).toBe("First save");
  });

  it("shows a public dashboard to everyone, whatever connections they can read", async () => {
    const owner = await auth.createUser({ email: "panel-owner@corp.com", password: "pw12345678" });
    const outsider = await auth.createUser({ email: "panel-outsider@corp.com", password: "pw12345678" });
    const billing = await store.addConnection(connection("billing_db"));
    const dash = await dashboard.addDashboard({ name: "Billing", ownerId: owner.id, shared: true, panels: [panel(billing.id)] });

    expect((await dashboard.listDashboards({ userId: outsider.id })).rows.map((d) => d.id)).toContain(dash.id);
  });

  it("shows a team dashboard only to members of its teams", async () => {
    const owner = await auth.createUser({ email: "team-owner@corp.com", password: "pw12345678" });
    const member = await auth.createUser({ email: "team-member@corp.com", password: "pw12345678" });
    const outsider = await auth.createUser({ email: "team-outsider@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "Audience" }, owner.id);
    await auth.addTeamMember(team.id, member.id);
    const dash = await dashboard.addDashboard({ name: "Team only", ownerId: owner.id, teams: [team.id] });

    expect((await dashboard.listDashboards({ userId: member.id })).rows.map((d) => d.id)).toContain(dash.id);
    expect((await dashboard.listDashboards({ userId: outsider.id })).rows.map((d) => d.id)).not.toContain(dash.id);
    expect(await canAccessDashboard(outsider, dash)).toBe(false);
    expect(await canAccessDashboard(member, dash)).toBe(true);
  });

  it("keeps a panel-less dashboard visible — there is nothing to be denied yet", async () => {
    const owner = await auth.createUser({ email: "empty-owner@corp.com", password: "pw12345678" });
    const viewer = await auth.createUser({ email: "empty-viewer@corp.com", password: "pw12345678" });
    const dash = await dashboard.addDashboard({ name: "Blank slate", ownerId: owner.id, shared: true });
    expect((await dashboard.listDashboards({ userId: viewer.id })).rows.map((d) => d.id)).toContain(dash.id);
  });

  it("locks a multi-connection panel for editing unless every connection is readable", async () => {
    const owner = await auth.createUser({ email: "fed-owner@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "FedTeam" }, owner.id);
    const half = await store.addConnection(connection("fed_half"));
    const other = await store.addConnection(connection("fed_other"));
    await auth.setTeamGrant(team.id, half.id, "read");
    const federated = panel(half.id, other.id);
    await dashboard.addDashboard({ name: "Federated", ownerId: owner.id, teams: [team.id], panels: [federated] });

    expect(await lockedPanelIds(owner, [federated])).toEqual([federated.id]);
  });

  it("a dashboard with no team share and shared=false is invisible to a non-owner", async () => {
    const owner = await auth.createUser({ email: "solo-owner@corp.com", password: "pw12345678" });
    const other = await auth.createUser({ email: "solo-other@corp.com", password: "pw12345678" });
    const dash = await dashboard.addDashboard({ name: "Solo private", ownerId: owner.id, shared: false });
    expect((await dashboard.listDashboards({ userId: other.id })).rows.map((d) => d.id)).not.toContain(dash.id);
    expect((await dashboard.listDashboards({ userId: owner.id })).rows.map((d) => d.id)).toContain(dash.id);
  });
});

describe("ownership integrity", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("countOwnedResources reflects dashboards owned by a user", async () => {
    const user = await auth.createUser({ email: "owner-count@corp.com", password: "pw12345678" });
    const none = { sharedDashboards: 0, privateDashboards: 0, privateViews: 0, privateFilters: 0 };
    expect(await store.countOwnedResources(user.id)).toEqual(none);
    await dashboard.addDashboard({ name: "Mine", ownerId: user.id, shared: false });
    await dashboard.addDashboard({ name: "Ours", ownerId: user.id, shared: true });
    expect(await store.countOwnedResources(user.id)).toEqual({ ...none, sharedDashboards: 1, privateDashboards: 1 });
  });

  it("deleteUser keeps their shared saved views without an owner and drops the private ones", async () => {
    const leaver = await auth.createUser({ email: "view-leaver@corp.com", password: "pw12345678" });
    const conn = await store.addConnection(connection("leaver_db"));
    const view = { connectionId: conn.id, schema: "public", table: "orders", config: {} as SavedView["config"] };
    const shared = await store.addSavedView({ ...view, ownerId: leaver.id, shared: true, name: "Shared" });
    const mine = await store.addSavedView({ ...view, ownerId: leaver.id, shared: false, name: "Private" });

    await auth.deleteUser(leaver.id);

    expect((await store.getSavedView(shared.id))?.ownerId).toBe("");
    expect(await store.getSavedView(mine.id)).toBeNull();
  });

  it("deleteUser hands a team dashboard to a manager of its teams, and a public one to an admin", async () => {
    const owner = await auth.createUser({ email: "dash-leaver@corp.com", password: "pw12345678" });
    const manager = await auth.createUser({ email: "dash-manager@corp.com", password: "pw12345678" });
    await createAdmin({ email: "dash-admin@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "dash-handover" }, manager.id);
    await auth.addTeamMember(team.id, owner.id, "editor");
    const teamDash = await dashboard.addDashboard({ name: "Team's", ownerId: owner.id, shared: false, teams: [team.id] });
    const publicDash = await dashboard.addDashboard({ name: "Everyone's", ownerId: owner.id, shared: true });

    await auth.deleteUser(owner.id);

    expect((await dashboard.getDashboard(teamDash.id))?.ownerId).toBe(manager.id);
    const publicOwner = await auth.getUserById((await dashboard.getDashboard(publicDash.id))?.ownerId ?? "");
    expect(publicOwner?.isAdmin).toBe(true);
  });

  it("deleteUser deletes their private dashboards and saved views and leaves shared saved views to admins", async () => {
    const leaver = await auth.createUser({ email: "private-leaver@corp.com", password: "pw12345678" });
    const conn = await store.addConnection(connection("private_leaver_db"));
    const privateDash = await dashboard.addDashboard({ name: "Private", ownerId: leaver.id, shared: false, panels: [panel(conn.id)] });
    const view = { ownerId: leaver.id, tags: ["draft"], connections: [conn.id], spec: panelSpec(1) };
    const privateView = await views.addExploreView({ ...view, shared: false, name: "Private query" });
    const sharedView = await views.addExploreView({ ...view, shared: true, name: "Shared query" });

    await auth.deleteUser(leaver.id);

    expect(await dashboard.getDashboard(privateDash.id)).toBeNull();
    expect(await views.getExploreView(privateView.id, leaver.id)).toBeNull();
    expect((await views.getExploreView(sharedView.id, leaver.id))?.ownerId).toBe("");
  });

  it("listExploreViews filters saved views by any connection they use", async () => {
    const author = await auth.createUser({ email: "view-filter@corp.com", password: "pw12345678" });
    const app = await store.addConnection(connection("view_filter_app"));
    const events = await store.addConnection(connection("view_filter_events"));
    const base = { ownerId: author.id, shared: false, tags: [], spec: panelSpec(1) };
    const appOnly = await views.addExploreView({ ...base, name: "App only", connections: [app.id] });
    const both = await views.addExploreView({ ...base, name: "Both", connections: [app.id, events.id] });

    const ids = async (connectionId?: string) => (await views.listExploreViews(author.id, connectionId)).map((v) => v.id);

    expect(await ids(events.id)).toEqual([both.id]);
    expect((await ids(app.id)).toSorted()).toEqual([appOnly.id, both.id].toSorted());
    expect(await ids()).toEqual(expect.arrayContaining([appOnly.id, both.id]));
  });

  it("deleteUser hands shared saved views to a manager of their team that can read the connection", async () => {
    const manager = await auth.createUser({ email: "view-manager@corp.com", password: "pw12345678" });
    const outsider = await auth.createUser({ email: "view-outsider@corp.com", password: "pw12345678" });
    const leaver = await auth.createUser({ email: "view-leaver2@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "ViewHandover" }, manager.id);
    const otherTeam = await auth.createTeam({ name: "ViewHandoverOther" }, outsider.id);
    await auth.addTeamMember(team.id, leaver.id, "editor");
    await auth.addTeamMember(otherTeam.id, leaver.id, "editor");
    const granted = await store.addConnection(connection("handover_db"));
    const ungranted = await store.addConnection(connection("handover_other_db"));
    await auth.setTeamGrant(team.id, granted.id, "read");
    const view = { schema: "public", table: "orders", config: {} as SavedView["config"], ownerId: leaver.id, shared: true };
    const handed = await store.addSavedView({ ...view, connectionId: granted.id, name: "Handed" });
    const orphaned = await store.addSavedView({ ...view, connectionId: ungranted.id, name: "Orphaned" });

    await auth.deleteUser(leaver.id);

    expect((await store.getSavedView(handed.id))?.ownerId).toBe(manager.id);
    expect((await store.getSavedView(orphaned.id))?.ownerId).toBe("");
  });

  it("updateDashboard moves a dashboard to a new owner", async () => {
    const from = await auth.createUser({ email: "from@corp.com", password: "pw12345678" });
    const to = await auth.createUser({ email: "to@corp.com", password: "pw12345678" });
    const dash = await dashboard.addDashboard({ name: "Moved", ownerId: from.id, shared: true });

    await dashboard.updateDashboard(dash.id, { ownerId: to.id });

    expect((await dashboard.getDashboard(dash.id))?.ownerId).toBe(to.id);
    expect((await store.countOwnedResources(from.id)).sharedDashboards).toBe(0);
  });
});

describe("grant delegation", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("refuses to grant access the actor does not have", async () => {
    const manager = await auth.createUser({ email: "grant-mgr@corp.com", password: "pw12345678" });
    const conn = await store.addConnection(connection("grant-unreachable"));
    await expect(permission.grantable(manager, conn.id, "read")).rejects.toThrow(/do not have yourself/);
    await expect(permission.grantable(manager, conn.id, "write")).rejects.toThrow(/do not have yourself/);
  });

  it("refuses to escalate read access into a write grant", async () => {
    const manager = await auth.createUser({ email: "grant-reader@corp.com", password: "pw12345678" });
    const conn = await store.addConnection(connection("grant-readonly"));
    const team = await auth.createTeam({ name: "readers" }, manager.id);
    await auth.setTeamGrant(team.id, conn.id, "read");

    await expect(permission.grantable(manager, conn.id, "read")).resolves.not.toThrow();
    await expect(permission.grantable(manager, conn.id, "write")).rejects.toThrow(/do not have yourself/);
  });

  it("allows passing on access the actor holds, and always allows revoking", async () => {
    const manager = await auth.createUser({ email: "grant-writer@corp.com", password: "pw12345678" });
    const conn = await store.addConnection(connection("grant-writable"));
    const team = await auth.createTeam({ name: "writers" }, manager.id);
    await auth.setTeamGrant(team.id, conn.id, "write");

    await expect(permission.grantable(manager, conn.id, "write")).resolves.not.toThrow();
    const stranger = await auth.createUser({ email: "grant-revoker@corp.com", password: "pw12345678" });
    await expect(permission.grantable(stranger, conn.id, null)).resolves.not.toThrow();
  });

  it("leaves admins unconstrained", async () => {
    const admin = await createAdmin({ email: "grant-admin@corp.com", password: "pw12345678" });
    const conn = await store.addConnection(connection("grant-admin-target"));
    await expect(permission.grantable(admin, conn.id, "write")).resolves.not.toThrow();
  });

  it("looks up a member's role by team name and ranks reader < editor < manager", async () => {
    const owner = await auth.createUser({ email: "perm-owner@corp.com", password: "pw12345678" });
    const editor = await auth.createUser({ email: "perm-editor@corp.com", password: "pw12345678" });
    const outsider = await auth.createUser({ email: "perm-outsider@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "perm_team", label: "Permission Team" }, owner.id);
    await auth.addTeamMember(team.id, editor.id, "editor");

    await signInAs(owner.id);
    await expect(permission.team("perm_team", "manager")).resolves.toMatchObject({ id: owner.id });
    await expect(permission.team("Permission Team", "reader")).rejects.toThrow();

    await signInAs(editor.id);
    await expect(permission.team("perm_team", "editor")).resolves.toMatchObject({ id: editor.id });
    await expect(permission.team("perm_team", "manager")).rejects.toThrow();
    await expect(permission.teamById(team.id, "editor")).resolves.toMatchObject({ id: editor.id });

    await signInAs(outsider.id);
    await expect(permission.team("perm_team", "reader")).rejects.toThrow();
    await expect(permission.teamById(team.id, "reader")).rejects.toThrow();
    sessionCookie.token = "";

    expect(hasTeamRole("editor", "reader")).toBe(true);
    expect(hasTeamRole("editor", "editor")).toBe(true);
    expect(hasTeamRole("editor", "manager")).toBe(false);
    expect(hasTeamRole(null, "reader")).toBe(false);
  });
});

describe("connection team filter", () => {
  it("offers only granting teams the user can see, and filters and labels connections by team", async () => {
    const admin = await createAdmin({ email: "team-filter-admin@corp.com", password: "pw12345678" });
    const created = await auth.createUser({ email: "team-filter-member@corp.com", password: "pw12345678" });
    const member = (await auth.getUserById(created.id))!;
    const a = await store.addConnection(connection("tf_a"));
    const b = await store.addConnection(connection("tf_b"));
    const analytics = await auth.createTeam({ name: "tf-analytics" }, admin.id, [admin.id]);
    const billing = await auth.createTeam({ name: "tf-billing" }, admin.id, [admin.id]);
    await auth.createTeam({ name: "tf-empty" }, admin.id, [admin.id]);
    await auth.addTeamMember(analytics.id, member.id);
    await auth.setTeamGrant(analytics.id, a.id, "write");
    await auth.setTeamGrant(billing.id, b.id, "read");

    const query = { q: "tf-", id: undefined, limit: 50 };
    expect((await auth.searchGrantingTeams(member, query)).map((t) => t.name)).toEqual(["tf-analytics"]);
    expect((await auth.searchGrantingTeams(admin, query)).map((t) => t.name)).toEqual(["tf-analytics", "tf-billing"]);

    const badges = await auth.listConnectionTeams(member, [a.id, b.id]);
    expect(badges[a.id]).toEqual([expect.objectContaining({ id: analytics.id, access: "write" })]);
    expect(badges[b.id]).toBeUndefined();

    const page = (teamId: string, teamMemberId: string | undefined) =>
      store.listConnectionsPage({ q: undefined, tags: [], engine: undefined, teamId, teamMemberId, readable: "all", limit: 50, offset: 0 });
    expect((await page(analytics.id, undefined)).rows.map((c) => c.name)).toEqual(["tf_a"]);
    expect((await page(billing.id, member.id)).rows).toEqual([]);
  });
});
