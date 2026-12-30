import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import type { ConnectionInput, DashboardVariable } from "@/lib/types";
import type { AppRole } from "@/lib/types/app";
import { testMetadataUrl } from "../support/metadata-url";
import { createAdmin } from "../support/admin-user";

const request = vi.hoisted(() => ({ token: "", authorization: "" }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(request.authorization ? { authorization: request.authorization } : {}),
  cookies: async () => ({
    get: () => (request.token ? { value: request.token } : undefined),
  }),
}));

process.env.LIZARD_METADATA_URL = await testMetadataUrl("apps");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";
process.env.LIZARD_AUTH_MODE = "hybrid";
process.env.LIZARD_SSO_URL = "https://client:secret@idp.example.com";
process.env.LIZARD_PUBLIC_URL = "https://lizard.example.com";

const { db } = await import("@/lib/metadata");
const store = await import("@/lib/metadata/store");
const dashboard = await import("@/lib/metadata/dashboard");
const { listConnectionOptions } = await import("@/lib/metadata/connection");
const auth = await import("@/lib/auth/store");
const apps = await import("@/lib/auth/apps");
const { permission } = await import("@/lib/auth/permission");
const { lockedPanelIds, resolveDashboardAudience } = await import("@/lib/auth/session");
const { actorOf } = await import("@/lib/auth/actor");
const { countAppRequest } = await import("@/lib/auth/app-request-limit");
const { listAudit, logAudit } = await import("@/lib/metadata/audit");
const { APP_REQUESTS_PER_MINUTE } = await import("@/config");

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

function basic(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}

let adminId: string;
let shopId: string;
let billingId: string;

interface AppKeyFixture {
  appId: string;
  keyId: string;
}

async function signInAsApp(ownerId: string, role: AppRole, connections: string[]): Promise<AppKeyFixture> {
  const appId = await apps.createApp(ownerId, { name: `${role} app`, role, connections });
  const { key, secret } = await apps.createAppKey(appId, "key", 90);
  request.authorization = basic(appId, secret);
  return { appId, keyId: key.id };
}

beforeAll(async () => {
  await store.initMetadataDb();
  shopId = (await store.addConnection(connection("shop"))).id;
  billingId = (await store.addConnection(connection("billing"))).id;
  adminId = (await createAdmin({ email: "apps-admin@example.com", password: "password123", name: null })).id;
});

beforeEach(() => {
  request.token = "";
  request.authorization = "";
});

describe("app sign-in", () => {
  it("signs in as the owner without admin rights", async () => {
    await signInAsApp(adminId, "reader", [shopId]);
    const user = await permission();
    expect(user.id).toBe(adminId);
    expect(user.isAdmin).toBe(false);
    expect(user.app?.connections).toEqual([shopId]);
  });

  it("refuses a wrong secret, an expired key and a disabled owner", async () => {
    const owner = await auth.createUser({ email: "apps-owner@example.com", password: "password123", name: null });
    const { appId, keyId } = await signInAsApp(owner.id, "reader", [shopId]);
    const valid = request.authorization;
    await expect(permission()).resolves.toMatchObject({ id: owner.id });

    request.authorization = basic(appId, "wrong");
    await expect(permission()).rejects.toMatchObject({ status: 401 });

    request.authorization = valid;
    await auth.updateUser(owner.id, { name: undefined, disabled: true, password: undefined });
    await expect(permission()).rejects.toMatchObject({ status: 401 });
    await auth.updateUser(owner.id, { name: undefined, disabled: false, password: undefined });

    await db().updateTable("app_keys").set({ expires_at: new Date(0).toISOString() }).where("id", "=", keyId).execute();
    await expect(permission()).rejects.toMatchObject({ status: 401 });
  });

  it("stops working when a single sign-on owner hasn't signed in for 30 days", async () => {
    const identity = { issuer: "https://idp.example.com", subject: "apps-sso" };
    const owner = await auth.createSSOUser({ email: "apps-sso@example.com", name: null, identity });
    await signInAsApp(owner.id, "reader", [shopId]);
    await expect(permission()).resolves.toMatchObject({ id: owner.id });

    const longAgo = new Date(Date.now() - 31 * 86_400_000).toISOString();
    await db().updateTable("users").set({ last_sign_in_at: longAgo }).where("id", "=", owner.id).execute();
    await expect(permission()).rejects.toMatchObject({ status: 401 });

    await auth.createSession(owner.id, "sso");
    await expect(permission()).resolves.toMatchObject({ id: owner.id });
  });

  it("refuses an app that sends too many requests", async () => {
    const { appId } = await signInAsApp(adminId, "reader", [shopId]);
    for (let i = 0; i < APP_REQUESTS_PER_MINUTE; i++) await countAppRequest(appId);
    await expect(permission()).rejects.toMatchObject({ status: 429 });
  });

  it("picks the cookie or the header by type", async () => {
    await signInAsApp(adminId, "reader", [shopId]);
    await expect(permission("session")).rejects.toMatchObject({ status: 401 });
    expect((await permission("app")).app).toBeDefined();

    request.token = (await auth.createSession(adminId, "password")).token;
    expect((await permission("session")).app).toBeUndefined();

    request.authorization = basic("proxy-user", "proxy-password");
    expect((await permission()).isAdmin).toBe(true);
    await expect(permission("app")).rejects.toMatchObject({ status: 401 });
  });
});

describe("app access", () => {
  it("only reads the connections chosen for it", async () => {
    await signInAsApp(adminId, "editor", [shopId]);
    await expect(permission.connection(shopId, "read")).resolves.toBeDefined();
    await expect(permission.connection(shopId, "write")).rejects.toMatchObject({ status: 403 });
    await expect(permission.connection(billingId, "read")).rejects.toMatchObject({ status: 403 });

    const { rows, total } = await listConnectionOptions({ user: await permission(), q: undefined, tags: [], limit: 10 });
    expect(rows.map((r) => r.id)).toEqual([shopId]);
    expect(rows[0]?.actorCanWrite).toBe(false);
    expect(total).toBe(1);
  });

  it("loses a connection its owner can no longer read", async () => {
    const owner = await auth.createUser({ email: "apps-no-grant@example.com", password: "password123", name: null });
    await signInAsApp(owner.id, "reader", [shopId]);
    expect((await permission()).app?.connections).toEqual([]);
    await expect(permission.connection(shopId)).rejects.toMatchObject({ status: 403 });
  });

  it("never manages people or connections, even for an admin's app", async () => {
    await signInAsApp(adminId, "editor", [shopId]);
    await expect(permission.admin()).rejects.toMatchObject({ status: 401 });
    await expect(permission.anyTeam("manager")).rejects.toMatchObject({ status: 401 });
    await expect(permission.manage(shopId)).rejects.toMatchObject({ status: 401 });
    await expect(permission.metadata(shopId)).rejects.toMatchObject({ status: 401 });
  });

  it("caps dashboard access at the app's role", async () => {
    const dash = await dashboard.addDashboard({ name: "Sales", ownerId: adminId, shared: false });
    const own = { ownerId: adminId, teams: [] };

    await signInAsApp(adminId, "reader", [shopId]);
    await expect(permission.dashboard(dash.id, "view")).resolves.toBeDefined();
    await expect(permission.dashboard(dash.id, "edit")).rejects.toMatchObject({ status: 403 });
    await expect(permission.anyTeam("editor")).rejects.toMatchObject({ status: 403 });
    expect((await permission.dashboard.checker(await permission()))(own)).toEqual([]);

    await signInAsApp(adminId, "editor", [shopId]);
    await expect(permission.dashboard(dash.id, "edit")).resolves.toBeDefined();
    await expect(permission.dashboard(dash.id, "manage")).rejects.toMatchObject({ status: 403 });
    expect((await permission.dashboard.checker(await permission()))(own)).toEqual(["edit"]);

    const audience = await resolveDashboardAudience(await permission(), { shared: true });
    expect(audience).toEqual({ shared: false, teams: [] });
  });

  it("only checks dashboard variables' connections for apps", async () => {
    const source = { kind: "query", target: "single", connections: [billingId], sql: "SELECT 1", dialect: "postgres" } as const;
    const variable = { name: "plan", label: "Plan", type: "select", value: "", source } as unknown as DashboardVariable;
    await signInAsApp(adminId, "reader", [shopId]);
    const app = await permission();
    await expect(permission.dashboard.variables(app, "read", [variable])).rejects.toMatchObject({ status: 403 });
    expect(await lockedPanelIds(app, [{ id: "a", connections: [billingId] }, { id: "b", connections: [shopId] }])).toEqual(["a"]);

    const { app: _app, ...person } = app;
    await expect(permission.dashboard.variables(person, "read", [variable])).resolves.toBeUndefined();
  });

  it("only lets people give a role they hold", async () => {
    const reader = await auth.createUser({ email: "apps-reader@example.com", password: "password123", name: null });
    request.token = (await auth.createSession(reader.id, "password")).token;
    await expect(permission.app("reader")).resolves.toBeDefined();
    await expect(permission.app("editor")).rejects.toMatchObject({ status: 403 });

    const appId = await apps.createApp(reader.id, { name: "Demoted", role: "editor", connections: [shopId] });
    expect(await apps.getApp(appId)).toMatchObject({ role: "editor", effectiveRole: "reader" });
  });

  it("records the app in the audit log", async () => {
    const { appId } = await signInAsApp(adminId, "reader", [shopId]);
    logAudit({ actor: actorOf(await permission()), action: "app_audit_test" });
    const [row] = await listAudit(1, 0, { action: "app_audit_test" });
    expect(row).toMatchObject({ actor: adminId, app_id: appId, app_name: "reader app" });
  });
});
