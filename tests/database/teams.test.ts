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
const { assertCanReadPanels, assertDashboardEditAccess } = await import("@/lib/auth/session");

async function signInAs(userId: string): Promise<void> {
  sessionCookie.token = (await auth.createSession(userId)).token;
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

function panelSpec(...connections: string[]): BlockSpec {
  return {
    title: connections.join(" + "),
    query: {
      target: connections.length > 1 ? "federated" : "single",
      connections,
      sql: "SELECT 1",
      dialect: "postgres",
    },
    view: { kind: "table" },
  };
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

    const dash = await dashboard.addDashboard({ name: "Draft", ownerId: owner.id, shared: false });
    await dashboard.addPanel(v7(), dash.id, panelSpec("private_db"));

    expect((await dashboard.listDashboards({ userId: reader.id })).rows.map((d) => d.id)).not.toContain(dash.id);
    expect((await dashboard.listDashboards({ userId: owner.id })).rows.map((d) => d.id)).toContain(dash.id);
    expect((await dashboard.listDashboards({ userId: reader.id, isAdmin: true })).rows.map((d) => d.id)).toContain(dash.id);
  });

  it("refuses panel changes when the caller can't read every panel involved", async () => {
    const owner = await auth.createUser({ email: "partial-owner@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "PartialReaders" }, owner.id);
    const readable = await store.addConnection(connection("partial_readable_db"));
    await store.addConnection(connection("partial_hidden_db"));
    await auth.setTeamGrant(team.id, readable.id, "read");
    const dash = await dashboard.addDashboard({ name: "Partial", ownerId: owner.id, shared: true });
    const visible = await dashboard.addPanel(v7(), dash.id, panelSpec("partial_readable_db"));
    const hidden = await dashboard.addPanel(v7(), dash.id, panelSpec("partial_hidden_db"));

    await expect(assertCanReadPanels(owner, [visible])).resolves.toBeUndefined();
    await expect(assertCanReadPanels(owner, [visible, hidden])).rejects.toThrow("panels on connections you can't read");
  });

  it("lets only the owner and admins edit, even a public dashboard", async () => {
    const owner = await auth.createUser({ email: "edit-owner@corp.com", password: "pw12345678" });
    const editor = await auth.createUser({ email: "edit-editor@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "EditTeam" }, owner.id);
    await auth.addTeamMember(team.id, editor.id, "editor");
    const dash = await dashboard.addDashboard({ name: "Public", ownerId: owner.id, shared: true });

    expect(() => assertDashboardEditAccess(owner, dash)).not.toThrow();
    expect(() => assertDashboardEditAccess({ ...editor, isAdmin: true }, dash)).not.toThrow();
    expect(() => assertDashboardEditAccess(editor, dash)).toThrow(/owner or an admin/);
  });

  it("hides a shared dashboard whose every panel queries a connection the viewer cannot read", async () => {
    const owner = await auth.createUser({ email: "panel-owner@corp.com", password: "pw12345678" });
    const insider = await auth.createUser({ email: "panel-insider@corp.com", password: "pw12345678" });
    const outsider = await auth.createUser({ email: "panel-outsider@corp.com", password: "pw12345678" });
    const granted = await auth.createTeam({ name: "PanelGranted" }, owner.id);
    const ungranted = await auth.createTeam({ name: "PanelUngranted" }, owner.id);
    await auth.addTeamMember(granted.id, insider.id);
    await auth.addTeamMember(ungranted.id, outsider.id);

    const conn = await store.addConnection(connection("billing_db"));
    await auth.setTeamGrant(granted.id, conn.id, "read");

    const dash = await dashboard.addDashboard({ name: "Billing", ownerId: owner.id, shared: true });
    await dashboard.addPanel(v7(), dash.id, panelSpec("billing_db"));

    expect((await dashboard.listDashboards({ userId: insider.id })).rows.map((d) => d.id)).toContain(dash.id);
    expect((await dashboard.listDashboards({ userId: outsider.id })).rows.map((d) => d.id)).not.toContain(dash.id);
    expect((await dashboard.listDashboards({ userId: owner.id })).rows.map((d) => d.id)).toContain(dash.id);
    expect((await dashboard.listDashboards({ userId: outsider.id, isAdmin: true })).rows.map((d) => d.id)).toContain(dash.id);
  });

  it("keeps a panel-less dashboard visible — there is nothing to be denied yet", async () => {
    const owner = await auth.createUser({ email: "empty-owner@corp.com", password: "pw12345678" });
    const viewer = await auth.createUser({ email: "empty-viewer@corp.com", password: "pw12345678" });
    const dash = await dashboard.addDashboard({ name: "Blank slate", ownerId: owner.id, shared: true });
    expect((await dashboard.listDashboards({ userId: viewer.id })).rows.map((d) => d.id)).toContain(dash.id);
  });

  it("shows a dashboard when at least one of its panels is readable", async () => {
    const owner = await auth.createUser({ email: "mixed-owner@corp.com", password: "pw12345678" });
    const viewer = await auth.createUser({ email: "mixed-viewer@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "MixedTeam" }, owner.id);
    await auth.addTeamMember(team.id, viewer.id);
    const readable = await store.addConnection(connection("mixed_readable"));
    await store.addConnection(connection("mixed_secret"));
    await auth.setTeamGrant(team.id, readable.id, "read");

    const dash = await dashboard.addDashboard({ name: "Mixed", ownerId: owner.id, shared: true });
    await dashboard.addPanel(v7(), dash.id, panelSpec("mixed_secret"));
    await dashboard.addPanel(v7(), dash.id, panelSpec("mixed_readable"));

    expect((await dashboard.listDashboards({ userId: viewer.id })).rows.map((d) => d.id)).toContain(dash.id);
  });

  it("hides a multi-connection panel unless every connection is readable", async () => {
    const owner = await auth.createUser({ email: "fed-owner@corp.com", password: "pw12345678" });
    const viewer = await auth.createUser({ email: "fed-viewer@corp.com", password: "pw12345678" });
    const team = await auth.createTeam({ name: "FedTeam" }, owner.id);
    await auth.addTeamMember(team.id, viewer.id);
    const half = await store.addConnection(connection("fed_half"));
    await store.addConnection(connection("fed_other"));
    await auth.setTeamGrant(team.id, half.id, "read");

    const dash = await dashboard.addDashboard({ name: "Federated", ownerId: owner.id, shared: true });
    await dashboard.addPanel(v7(), dash.id, panelSpec("fed_half", "fed_other"));

    expect((await dashboard.listDashboards({ userId: viewer.id })).rows.map((d) => d.id)).not.toContain(dash.id);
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

  it("deleteUser refuses while the user owns a public dashboard", async () => {
    const owner = await auth.createUser({ email: "public-owner@corp.com", password: "pw12345678" });
    await dashboard.addDashboard({ name: "Everyone's", ownerId: owner.id, shared: true });

    await expect(auth.deleteUser(owner.id)).rejects.toThrow("owns 1 public dashboard");
    expect(await auth.getUserById(owner.id)).not.toBeNull();
  });

  it("deleteUser deletes their private dashboards and saved views and leaves shared saved views to admins", async () => {
    const leaver = await auth.createUser({ email: "private-leaver@corp.com", password: "pw12345678" });
    const conn = await store.addConnection(connection("private_leaver_db"));
    const privateDash = await dashboard.addDashboard({ name: "Private", ownerId: leaver.id, shared: false });
    await dashboard.addPanel(v7(), privateDash.id, panelSpec(conn.id));
    const view = { ownerId: leaver.id, tags: ["draft"], spec: panelSpec(conn.id) };
    const privateView = await views.addExploreView({ ...view, shared: false, name: "Private query" });
    const sharedView = await views.addExploreView({ ...view, shared: true, name: "Shared query" });

    await auth.deleteUser(leaver.id);

    expect(await dashboard.getDashboard(privateDash.id)).toBeNull();
    expect(await views.getExploreView(privateView.id, leaver.id)).toBeNull();
    expect((await views.getExploreView(sharedView.id, leaver.id))?.ownerId).toBe("");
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
