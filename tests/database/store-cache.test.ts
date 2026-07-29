// The store's caches are only safe because invalidation is precise — every
// mutation goes through these functions, so a stale read is a real bug, not a
// tolerable window. This exercises that against an actual SQLite file.
import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnectionInput } from "@/lib/types";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-test-")), "meta.sqlite");
// Storing a connection encrypts its password, and there is no keyless mode —
// the server won't start without this, so tests shouldn't pretend otherwise.
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");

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

describe("connection registry cache", () => {
  beforeAll(() => store.initMetadataDb());

  it("sees an added connection by both id and name", () => {
    const c = store.addConnection(connection("probe"));
    expect(store.getConnection("probe")?.id).toBe(c.id);
    expect(store.getConnection(c.id)?.name).toBe("probe");
    expect(store.listConnections(["probe"]).map((x) => x.id)).toEqual([c.id]);
    store.deleteConnection(c.id);
  });

  it("sees a rename, and forgets the old name", () => {
    const c = store.addConnection(connection("before"));
    store.updateConnection(c.id, { name: "after" });
    expect(store.getConnection("after")?.id).toBe(c.id);
    expect(store.getConnection("before")).toBeNull();
    store.deleteConnection(c.id);
  });

  it("forgets a deleted connection", () => {
    const c = store.addConnection(connection("gone"));
    store.deleteConnection(c.id);
    expect(store.getConnection("gone")).toBeNull();
    expect(store.getConnection(c.id)).toBeNull();
  });
});

describe("override caches", () => {
  beforeAll(() => store.initMetadataDb());

  it("reflects writes immediately, scoped to the connection they belong to", () => {
    const a = store.addConnection(connection("ov-a"));
    const b = store.addConnection(connection("ov-b"));

    // Empty is a cached value too — it must not go stale when a row appears.
    expect(store.listTableOverridesForConnection(a.id)).toEqual([]);
    expect(store.listTableOverridesForConnection(b.id)).toEqual([]);

    store.setTableOverride({
      connectionId: a.id,
      schema: "public",
      table: "users",
      label: "Users",
      hidden: false,
      displayColumn: null,
      primaryKey: null,
      searchable: true,
      defaultSort: null,
      defaultSortDir: null,
    });

    expect(store.listTableOverridesForConnection(a.id).map((o) => o.label)).toEqual(["Users"]);
    // Invalidating one connection must not drop another's entry.
    expect(store.listTableOverridesForConnection(b.id)).toEqual([]);

    store.setTableOverride({
      connectionId: a.id,
      schema: "public",
      table: "users",
      label: "People",
      hidden: false,
      displayColumn: null,
      primaryKey: null,
      searchable: true,
      defaultSort: null,
      defaultSortDir: null,
    });
    expect(store.listTableOverridesForConnection(a.id).map((o) => o.label)).toEqual(["People"]);

    store.setColumnOverride({
      connectionId: b.id,
      schema: "public",
      table: "t",
      column: "c",
      label: "C",
      widget: null,
      hidden: false,
      hiddenInGrid: false,
      showOnCard: false,
      readonly: false,
      redacted: false,
      sortOrder: null,
      help: null,
      options: null,
      optionLabels: null,
    });
    expect(store.getColumnOverrides(b.id, "public", "t").map((o) => o.label)).toEqual(["C"]);
    expect(store.getColumnOverrides(a.id, "public", "t")).toEqual([]);

    store.deleteConnection(a.id);
    store.deleteConnection(b.id);
  });
});
