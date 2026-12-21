import { describe, it, expect, beforeAll } from "vitest";
import type { BlockSpec, DashboardVariable } from "@/lib/types";
import { variableConnections } from "@/lib/dashboard-variables";
import { v7 } from "@/lib/uuid";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("dashboard-content");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const dashboard = await import("@/lib/metadata/dashboard");
const auth = await import("@/lib/auth/store");
const { panelPositionSchema } = await import("@/lib/schemas/dashboard");

const SPEC: BlockSpec = { query: { target: "single", sql: "SELECT 1", dialect: "postgres" }, view: { kind: "table" } };

let connectionId = "";

function panel(title: string, y = 0) {
  return { id: v7(), title, connections: [connectionId], spec: SPEC, x: 0, y, w: 6, h: 8 };
}

describe("saveDashboardContent", () => {
  beforeAll(async () => {
    await store.initMetadataDb();
    const conn = await store.addConnection({
      name: "c",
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
    });
    connectionId = conn.id;
  });

  it("adds, updates and removes panels in one save and records one version", async () => {
    const owner = await auth.createUser({ email: "content-a@corp.com", password: "pw12345678" });
    const keep = panel("Keep");
    const drop = panel("Drop", 8);
    const d = await dashboard.addDashboard({ name: "A", ownerId: owner.id, panels: [keep, drop] });
    const added = panel("Added", 16);

    await dashboard.saveDashboardContent(d.id, { panels: [{ ...keep, title: "Kept, renamed", w: 12 }, added] }, owner.id);

    const saved = (await dashboard.getDashboard(d.id))!;
    expect(saved.panels.map((p) => p.title).toSorted()).toEqual(["Added", "Kept, renamed"]);
    expect(saved.panels.find((p) => p.id === keep.id)?.w).toBe(12);
    const versions = await dashboard.listDashboardVersions(d.id);
    expect(versions).toHaveLength(1);
    expect(versions[0]?.createdBy).toBe(owner.id);
    expect(versions[0]?.snapshot.panels.map((p) => p.connections)).toEqual([[connectionId], [connectionId]]);
  });

  it("drops removed panels from collapsed rows", async () => {
    const owner = await auth.createUser({ email: "content-b@corp.com", password: "pw12345678" });
    const a = panel("A");
    const b = panel("B");
    const row = { id: v7(), title: "Row", y: 0, collapsed: true, panelIds: [a.id, b.id] };
    const d = await dashboard.addDashboard({ name: "B", ownerId: owner.id, options: { rows: [row] }, panels: [a, b] });

    await dashboard.saveDashboardContent(d.id, { panels: [a], options: { rows: [row] } }, owner.id);

    expect((await dashboard.getDashboard(d.id))?.options.rows?.[0]?.panelIds).toEqual([a.id]);
  });

  it("leaves everything as it was when a save fails part-way", async () => {
    const owner = await auth.createUser({ email: "content-c@corp.com", password: "pw12345678" });
    const first = panel("First");
    const other = await dashboard.addDashboard({ name: "Other", ownerId: owner.id, panels: [first] });
    const d = await dashboard.addDashboard({ name: "C", ownerId: owner.id, panels: [panel("Original")] });

    await expect(dashboard.saveDashboardContent(d.id, { name: "Renamed", panels: [panel("New"), first] }, owner.id)).rejects.toThrow();

    const after = (await dashboard.getDashboard(d.id))!;
    expect(after.name).toBe("C");
    expect(after.panels.map((p) => p.title)).toEqual(["Original"]);
    expect((await dashboard.getDashboard(other.id))?.panels).toHaveLength(1);
    expect(await dashboard.listDashboardVersions(d.id)).toHaveLength(0);
  });
});

describe("listDashboards by connection", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("returns only dashboards with a panel on that connection", async () => {
    const owner = await auth.createUser({ email: "by-connection@corp.com", password: "pw12345678" });
    const using = await dashboard.addDashboard({ name: "Uses c", ownerId: owner.id, panels: [panel("P")] });
    const empty = await dashboard.addDashboard({ name: "Empty", ownerId: owner.id });

    const ids = (await dashboard.listDashboards({ userId: owner.id, connectionId })).rows.map((d) => d.id);
    expect(ids).toContain(using.id);
    expect(ids).not.toContain(empty.id);
    expect((await dashboard.listDashboards({ userId: owner.id, connectionId: "missing" })).rows).toEqual([]);
  });
});

describe("variable connections", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("stores ids whether a variable names its connection by id or by name, and exports names", async () => {
    const owner = await auth.createUser({ email: "variables-a@corp.com", password: "pw12345678" });
    const source = {
      kind: "query" as const,
      target: "single" as const,
      sql: "SELECT 1 AS v",
      dialect: "postgres" as const,
      valueField: "v",
    };
    const byName: DashboardVariable = { name: "a", label: "A", type: "select", value: "", source: { ...source, connections: ["c"] } };
    const byId: DashboardVariable = {
      name: "b",
      label: "B",
      type: "select",
      value: "",
      source: { ...source, connections: [connectionId] },
    };
    const d = await dashboard.addDashboard({ name: "Vars", ownerId: owner.id, variables: [byName, byId] });

    const saved = (await dashboard.getDashboard(d.id))!;
    expect(saved.variables.map(variableConnections)).toEqual([[connectionId], [connectionId]]);
    expect((await dashboard.dashboardExport(saved)).variables.map(variableConnections)).toEqual([["c"], ["c"]]);
  });
});

describe("updateDashboard history", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("records a version when the dashboard's content changes, and none for owner or tag changes", async () => {
    const owner = await auth.createUser({ email: "history-a@corp.com", password: "pw12345678" });
    const other = await auth.createUser({ email: "history-b@corp.com", password: "pw12345678" });
    const d = await dashboard.addDashboard({ name: "H", ownerId: owner.id });

    await dashboard.updateDashboard(d.id, { ownerId: other.id, tags: ["x"] }, owner.id);
    expect(await dashboard.listDashboardVersions(d.id)).toHaveLength(0);

    await dashboard.updateDashboard(d.id, { name: "Renamed" }, owner.id);
    const versions = await dashboard.listDashboardVersions(d.id);
    expect(versions).toHaveLength(1);
    expect(versions[0]?.snapshot.name).toBe("Renamed");
  });
});

describe("panelPositionSchema", () => {
  it("accepts whole-number positions inside the 12-column grid", () => {
    expect(panelPositionSchema.safeParse({ x: 6, y: 0, w: 6, h: 8 }).success).toBe(true);
  });

  it("rejects decimals, negatives and panels past the last column", () => {
    expect(panelPositionSchema.safeParse({ x: 0.5, y: 0, w: 6, h: 8 }).success).toBe(false);
    expect(panelPositionSchema.safeParse({ x: -1, y: 0, w: 6, h: 8 }).success).toBe(false);
    expect(panelPositionSchema.safeParse({ x: 8, y: 0, w: 6, h: 8 }).success).toBe(false);
    expect(panelPositionSchema.safeParse({ x: 0, y: 0, w: 13, h: 8 }).success).toBe(false);
  });
});
