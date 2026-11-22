import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("dashboards");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const dashboard = await import("@/lib/metadata/dashboard");

beforeAll(async () => {
  await store.initMetadataDb();
});

describe("listDashboards tag filter", () => {
  it("narrows to dashboards carrying every requested tag, and counts only those", async () => {
    const owner = "tag-owner";
    await dashboard.addDashboard({ name: "prod eu", ownerId: owner, tags: ["prod", "eu"] });
    await dashboard.addDashboard({ name: "prod us", ownerId: owner, tags: ["prod", "us"] });
    await dashboard.addDashboard({ name: "untagged", ownerId: owner });

    const all = await dashboard.listDashboards({ userId: owner });
    const prod = await dashboard.listDashboards({ userId: owner, tags: ["prod"] });
    const prodEu = await dashboard.listDashboards({ userId: owner, tags: ["prod", "eu"] });

    expect(prod.total).toBe(2);
    expect(prod.rows).toHaveLength(2);
    expect(prodEu.rows.map((d) => d.name)).toEqual(["prod eu"]);
    expect(prodEu.total).toBe(1);
    expect(all.total).toBeGreaterThan(prod.total);
  });

  it("applies the tag filter alongside the name search", async () => {
    const owner = "tag-owner-2";
    await dashboard.addDashboard({ name: "revenue weekly", ownerId: owner, tags: ["finance"] });
    await dashboard.addDashboard({ name: "revenue daily", ownerId: owner, tags: ["ops"] });

    const page = await dashboard.listDashboards({ userId: owner, q: "revenue", tags: ["finance"] });
    expect(page.rows.map((d) => d.name)).toEqual(["revenue weekly"]);
    expect(page.total).toBe(1);
  });
});

describe("deleteDashboard", () => {
  it("deletes a dashboard that has saved versions", async () => {
    const dash = await dashboard.addDashboard({ name: "with versions", ownerId: "owner-1" });
    await dashboard.addDashboardVersion(dash.id, "owner-1", {
      version: 1,
      name: dash.name,
      refreshSeconds: null,
      variables: [],
      panels: [],
    });
    await dashboard.addDashboardVersion(dash.id, "owner-1", {
      version: 1,
      name: dash.name,
      refreshSeconds: null,
      variables: [],
      panels: [],
    });
    expect(await dashboard.listDashboardVersions(dash.id)).toHaveLength(2);

    await expect(dashboard.deleteDashboard(dash.id)).resolves.not.toThrow();
    expect(await dashboard.getDashboard(dash.id)).toBeNull();
    expect(await dashboard.listDashboardVersions(dash.id)).toHaveLength(0);
  });
});
