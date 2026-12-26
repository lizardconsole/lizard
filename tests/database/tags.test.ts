import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";
import { createAdmin } from "../support/admin-user";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("tags");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const dashboard = await import("@/lib/metadata/dashboard");
const tags = await import("@/lib/metadata/tags");
const connection = await import("@/lib/metadata/connection");
const auth = await import("@/lib/auth/store");

describe("normalized tags", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("shares one vocabulary across entity kinds", async () => {
    const c = await store.addConnection({
      name: "tagconn",
      engine: "postgres",
      host: "h",
      port: 5432,
      database: "d",
      readUser: "u",
      readPassword: "p",
      writeUser: null,
      writePassword: null,
      ssl: false,
      allowedSchemas: null,
      options: null,
      tags: ["billing", "prod"],
    });
    const owner = await auth.createUser({ email: "t@corp.com", password: "pw12345678" });
    const d = await dashboard.addDashboard({ name: "D", ownerId: owner.id, tags: ["prod", "weekly"] });

    expect((await store.getConnection(c.id))?.tags).toEqual(["billing", "prod"]);
    expect((await dashboard.getDashboard(d.id))?.tags).toEqual(["prod", "weekly"]);
    expect(await tags.searchTags()).toEqual(expect.arrayContaining(["billing", "prod", "weekly"]));
    expect(await store.listConnectionTags()).toContain("billing");
    expect(await store.listConnectionTags()).not.toContain("weekly");
    expect(await dashboard.listDashboardTags()).not.toContain("billing");
  });

  it("dedupes tag names case-insensitively", async () => {
    const owner = await auth.createUser({ email: "t2@corp.com", password: "pw12345678" });
    const a = await dashboard.addDashboard({ name: "A", ownerId: owner.id, tags: ["Staging"] });
    const b = await dashboard.addDashboard({ name: "B", ownerId: owner.id, tags: ["staging"] });
    expect((await dashboard.getDashboard(a.id))?.tags).toEqual(["Staging"]);
    expect((await tags.searchTags()).filter((t) => t.toLowerCase() === "staging")).toHaveLength(1);
    expect((await dashboard.getDashboard(b.id))?.tags).toEqual(["Staging"]);
  });

  it("filters connections by tag with AND semantics", async () => {
    await store.addConnection({
      name: "both",
      engine: "postgres",
      host: "h",
      port: 5432,
      database: "d",
      readUser: "u",
      readPassword: "p",
      writeUser: null,
      writePassword: null,
      ssl: false,
      allowedSchemas: null,
      options: null,
      tags: ["eu", "pci"],
    });
    await store.addConnection({
      name: "oneonly",
      engine: "postgres",
      host: "h",
      port: 5432,
      database: "d",
      readUser: "u",
      readPassword: "p",
      writeUser: null,
      writePassword: null,
      ssl: false,
      allowedSchemas: null,
      options: null,
      tags: ["eu"],
    });
    const tagged = await store.listConnectionsPage({
      q: undefined,
      tags: ["eu", "pci"],
      engine: undefined,
      teamId: undefined,
      teamMemberId: undefined,
      readable: "all",
      limit: 50,
      offset: 0,
    });
    expect(tagged.rows.map((c) => c.name)).toEqual(["both"]);
    const admin = await createAdmin({ email: "tags-admin@corp.com", password: "pw12345678" });
    const page = await connection.listConnectionOptions({ user: admin, q: undefined, tags: ["eu"], limit: 50 });
    expect(page.rows.map((r) => r.name).sort()).toEqual(["both", "oneonly"]);
    expect(page.rows.find((r) => r.name === "both")?.tags).toEqual(["eu", "pci"]);
  });

  it("clears tags and prunes orphans", async () => {
    const owner = await auth.createUser({ email: "t3@corp.com", password: "pw12345678" });
    const d = await dashboard.addDashboard({ name: "Orphan", ownerId: owner.id, tags: ["lonely"] });
    expect(await tags.searchTags()).toContain("lonely");
    await dashboard.updateDashboard(d.id, { tags: [] });
    expect((await dashboard.getDashboard(d.id))?.tags).toEqual([]);
    expect(await tags.searchTags()).toContain("lonely");
    await tags.pruneOrphanTags();
    expect(await tags.searchTags()).not.toContain("lonely");
  });

  it("prefix-searches the shared vocabulary, bounded by limit", async () => {
    const owner = await auth.createUser({ email: "t4@corp.com", password: "pw12345678" });
    await dashboard.addDashboard({ name: "P", ownerId: owner.id, tags: ["alpha-one", "alpha-two", "beta"] });
    expect(await tags.searchTags("alpha")).toEqual(["alpha-one", "alpha-two"]);
    expect(await tags.searchTags("ALPHA")).toEqual(["alpha-one", "alpha-two"]);
    expect(await tags.searchTags("alpha", 1)).toEqual(["alpha-one"]);
    expect(await tags.searchTags("nomatch")).toEqual([]);
  });

  it("drops join rows when the entity is deleted", async () => {
    const c = await store.addConnection({
      name: "doomed",
      engine: "postgres",
      host: "h",
      port: 5432,
      database: "d",
      readUser: "u",
      readPassword: "p",
      writeUser: null,
      writePassword: null,
      ssl: false,
      allowedSchemas: null,
      options: null,
      tags: ["ghost"],
    });
    await store.deleteConnection(c.id);
    expect(await store.listConnectionTags()).not.toContain("ghost");
    expect(await tags.pruneOrphanTags()).toBeGreaterThan(0);
  });
});
