import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-tags-")), "meta.sqlite");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");

describe("normalized tags", () => {
  beforeAll(() => store.initMetadataDb());

  it("shares one vocabulary across entity kinds", () => {
    const c = store.addConnection({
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
    const owner = auth.createUser({ email: "t@corp.com", password: "pw12345678", role: "user" });
    const d = store.addDashboard({ name: "D", ownerId: owner.id, tags: ["prod", "weekly"] });

    expect(store.getConnection(c.id)?.tags).toEqual(["billing", "prod"]);
    expect(store.getDashboard(d.id)?.tags).toEqual(["prod", "weekly"]);
    // "prod" was coined on a connection and is offered on dashboards too.
    expect(store.searchTags()).toEqual(expect.arrayContaining(["billing", "prod", "weekly"]));
    // Facets stay per-entity so a filter chip can't match nothing.
    expect(store.listConnectionTags()).toContain("billing");
    expect(store.listConnectionTags()).not.toContain("weekly");
    expect(store.listDashboardTags()).not.toContain("billing");
  });

  it("dedupes tag names case-insensitively", () => {
    const owner = auth.createUser({ email: "t2@corp.com", password: "pw12345678", role: "user" });
    const a = store.addDashboard({ name: "A", ownerId: owner.id, tags: ["Staging"] });
    const b = store.addDashboard({ name: "B", ownerId: owner.id, tags: ["staging"] });
    expect(store.getDashboard(a.id)?.tags).toEqual(["Staging"]);
    // Second spelling reuses the first tag row rather than creating a twin.
    expect(store.searchTags().filter((t) => t.toLowerCase() === "staging")).toHaveLength(1);
    expect(store.getDashboard(b.id)?.tags).toEqual(["Staging"]);
  });

  it("filters connections by tag with AND semantics", () => {
    store.addConnection({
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
    store.addConnection({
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
    expect(store.listConnectionsByTags(["eu", "pci"]).map((c) => c.name)).toEqual(["both"]);
    const page = store.listConnectionOptions({ tags: ["eu"], readable: "all", limit: 50 });
    expect(page.rows.map((r) => r.name).sort()).toEqual(["both", "oneonly"]);
    expect(page.rows.find((r) => r.name === "both")?.tags).toEqual(["eu", "pci"]);
  });

  it("clears tags and prunes orphans", () => {
    const owner = auth.createUser({ email: "t3@corp.com", password: "pw12345678", role: "user" });
    const d = store.addDashboard({ name: "Orphan", ownerId: owner.id, tags: ["lonely"] });
    expect(store.searchTags()).toContain("lonely");
    store.updateDashboard(d.id, { tags: [] });
    expect(store.getDashboard(d.id)?.tags).toEqual([]);
    // Name survives the last untagging until swept.
    expect(store.searchTags()).toContain("lonely");
    store.pruneOrphanTags();
    expect(store.searchTags()).not.toContain("lonely");
  });

  it("prefix-searches the shared vocabulary, bounded by limit", () => {
    const owner = auth.createUser({ email: "t4@corp.com", password: "pw12345678", role: "user" });
    store.addDashboard({ name: "P", ownerId: owner.id, tags: ["alpha-one", "alpha-two", "beta"] });
    expect(store.searchTags("alpha")).toEqual(["alpha-one", "alpha-two"]);
    expect(store.searchTags("ALPHA")).toEqual(["alpha-one", "alpha-two"]);
    expect(store.searchTags("alpha", 1)).toEqual(["alpha-one"]);
    expect(store.searchTags("nomatch")).toEqual([]);
  });

  it("drops join rows when the entity is deleted", () => {
    const c = store.addConnection({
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
    store.deleteConnection(c.id);
    expect(store.listConnectionTags()).not.toContain("ghost");
    expect(store.pruneOrphanTags()).toBeGreaterThan(0);
  });
});
