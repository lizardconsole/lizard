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
