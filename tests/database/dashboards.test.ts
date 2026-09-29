import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("dashboards");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");

beforeAll(async () => {
  await store.initMetadataDb();
});

describe("listDashboards tag filter", () => {
  it("narrows to dashboards carrying every requested tag, and counts only those", async () => {
    const owner = "tag-owner";
    await store.addDashboard({ name: "prod eu", ownerId: owner, tags: ["prod", "eu"] });
    await store.addDashboard({ name: "prod us", ownerId: owner, tags: ["prod", "us"] });
    await store.addDashboard({ name: "untagged", ownerId: owner });

    const all = await store.listDashboards({ userId: owner });
    const prod = await store.listDashboards({ userId: owner, tags: ["prod"] });
    const prodEu = await store.listDashboards({ userId: owner, tags: ["prod", "eu"] });

    expect(prod.total).toBe(2);
    expect(prod.rows).toHaveLength(2);
    expect(prodEu.rows.map((d) => d.name)).toEqual(["prod eu"]);
    expect(prodEu.total).toBe(1);
    expect(all.total).toBeGreaterThan(prod.total);
  });

  it("applies the tag filter alongside the name search", async () => {
    const owner = "tag-owner-2";
    await store.addDashboard({ name: "revenue weekly", ownerId: owner, tags: ["finance"] });
    await store.addDashboard({ name: "revenue daily", ownerId: owner, tags: ["ops"] });

    const page = await store.listDashboards({ userId: owner, q: "revenue", tags: ["finance"] });
    expect(page.rows.map((d) => d.name)).toEqual(["revenue weekly"]);
    expect(page.total).toBe(1);
  });
});

describe("deleteDashboard", () => {
  it("deletes a dashboard that has saved versions", async () => {
    const dash = await store.addDashboard({ name: "with versions", ownerId: "owner-1" });
    await store.addDashboardVersion(dash.id, "owner-1", {
      version: 1,
      name: dash.name,
      refreshSeconds: null,
      variables: [],
      panels: [],
    });
    await store.addDashboardVersion(dash.id, "owner-1", {
      version: 1,
      name: dash.name,
      refreshSeconds: null,
      variables: [],
      panels: [],
    });
    expect(await store.listDashboardVersions(dash.id)).toHaveLength(2);

    await expect(store.deleteDashboard(dash.id)).resolves.not.toThrow();
    expect(await store.getDashboard(dash.id)).toBeNull();
    expect(await store.listDashboardVersions(dash.id)).toHaveLength(0);
  });
});
