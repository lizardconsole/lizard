import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-dashboards-")), "meta.sqlite");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");

beforeAll(() => {
  store.initMetadataDb();
});

describe("listDashboards tag filter", () => {
  it("narrows to dashboards carrying every requested tag, and counts only those", () => {
    const owner = "tag-owner";
    store.addDashboard({ name: "prod eu", ownerId: owner, tags: ["prod", "eu"] });
    store.addDashboard({ name: "prod us", ownerId: owner, tags: ["prod", "us"] });
    store.addDashboard({ name: "untagged", ownerId: owner });

    const all = store.listDashboards({ userId: owner });
    const prod = store.listDashboards({ userId: owner, tags: ["prod"] });
    const prodEu = store.listDashboards({ userId: owner, tags: ["prod", "eu"] });

    expect(prod.total).toBe(2);
    expect(prod.rows).toHaveLength(2);
    expect(prodEu.rows.map((d) => d.name)).toEqual(["prod eu"]);
    expect(prodEu.total).toBe(1);
    expect(all.total).toBeGreaterThan(prod.total);
  });

  it("applies the tag filter alongside the name search", () => {
    const owner = "tag-owner-2";
    store.addDashboard({ name: "revenue weekly", ownerId: owner, tags: ["finance"] });
    store.addDashboard({ name: "revenue daily", ownerId: owner, tags: ["ops"] });

    const page = store.listDashboards({ userId: owner, q: "revenue", tags: ["finance"] });
    expect(page.rows.map((d) => d.name)).toEqual(["revenue weekly"]);
    expect(page.total).toBe(1);
  });
});

describe("deleteDashboard", () => {
  it("deletes a dashboard that has saved versions", () => {
    const dash = store.addDashboard({ name: "with versions", ownerId: "owner-1" });
    store.addDashboardVersion(dash.id, "owner-1", {
      version: 1,
      name: dash.name,
      refreshSeconds: null,
      variables: [],
      panels: [],
    });
    store.addDashboardVersion(dash.id, "owner-1", {
      version: 1,
      name: dash.name,
      refreshSeconds: null,
      variables: [],
      panels: [],
    });
    expect(store.listDashboardVersions(dash.id)).toHaveLength(2);

    expect(() => store.deleteDashboard(dash.id)).not.toThrow();
    expect(store.getDashboard(dash.id)).toBeNull();
    expect(store.listDashboardVersions(dash.id)).toHaveLength(0);
  });
});
