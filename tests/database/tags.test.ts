import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("tags");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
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
    const owner = await auth.createUser({ email: "t@corp.com", password: "pw12345678", role: "user" });
    const d = await store.addDashboard({ name: "D", ownerId: owner.id, tags: ["prod", "weekly"] });

    expect((await store.getConnection(c.id))?.tags).toEqual(["billing", "prod"]);
    expect((await store.getDashboard(d.id))?.tags).toEqual(["prod", "weekly"]);
    expect(await store.searchTags()).toEqual(expect.arrayContaining(["billing", "prod", "weekly"]));
    expect(await store.listConnectionTags()).toContain("billing");
    expect(await store.listConnectionTags()).not.toContain("weekly");
    expect(await store.listDashboardTags()).not.toContain("billing");
  });

  it("dedupes tag names case-insensitively", async () => {
    const owner = await auth.createUser({ email: "t2@corp.com", password: "pw12345678", role: "user" });
    const a = await store.addDashboard({ name: "A", ownerId: owner.id, tags: ["Staging"] });
    const b = await store.addDashboard({ name: "B", ownerId: owner.id, tags: ["staging"] });
    expect((await store.getDashboard(a.id))?.tags).toEqual(["Staging"]);
    expect((await store.searchTags()).filter((t) => t.toLowerCase() === "staging")).toHaveLength(1);
    expect((await store.getDashboard(b.id))?.tags).toEqual(["Staging"]);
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
    expect((await store.listConnectionsByTags(["eu", "pci"])).map((c) => c.name)).toEqual(["both"]);
    const page = await store.listConnectionOptions({ q: undefined, tags: ["eu"], readable: "all", limit: 50 });
    expect(page.rows.map((r) => r.name).sort()).toEqual(["both", "oneonly"]);
    expect(page.rows.find((r) => r.name === "both")?.tags).toEqual(["eu", "pci"]);
  });

  it("clears tags and prunes orphans", async () => {
    const owner = await auth.createUser({ email: "t3@corp.com", password: "pw12345678", role: "user" });
    const d = await store.addDashboard({ name: "Orphan", ownerId: owner.id, tags: ["lonely"] });
    expect(await store.searchTags()).toContain("lonely");
    await store.updateDashboard(d.id, { tags: [] });
    expect((await store.getDashboard(d.id))?.tags).toEqual([]);
    expect(await store.searchTags()).toContain("lonely");
    await store.pruneOrphanTags();
    expect(await store.searchTags()).not.toContain("lonely");
  });

  it("prefix-searches the shared vocabulary, bounded by limit", async () => {
    const owner = await auth.createUser({ email: "t4@corp.com", password: "pw12345678", role: "user" });
    await store.addDashboard({ name: "P", ownerId: owner.id, tags: ["alpha-one", "alpha-two", "beta"] });
    expect(await store.searchTags("alpha")).toEqual(["alpha-one", "alpha-two"]);
    expect(await store.searchTags("ALPHA")).toEqual(["alpha-one", "alpha-two"]);
    expect(await store.searchTags("alpha", 1)).toEqual(["alpha-one"]);
    expect(await store.searchTags("nomatch")).toEqual([]);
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
    expect(await store.pruneOrphanTags()).toBeGreaterThan(0);
  });
});
