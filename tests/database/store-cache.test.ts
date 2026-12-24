import { describe, it, expect, beforeAll } from "vitest";
import type { ConnectionInput } from "@/lib/types";
import { v7 } from "@/lib/uuid";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("test");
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
  beforeAll(async () => await store.initMetadataDb());

  it("sees an added connection by both id and name", async () => {
    const c = await store.addConnection(connection("probe"));
    expect((await store.getConnection("probe"))?.id).toBe(c.id);
    expect((await store.getConnection(c.id))?.name).toBe("probe");
    expect((await store.getConnections(["probe"])).map((x) => x?.id)).toEqual([c.id]);
    await store.deleteConnection(c.id);
  });

  it("sees a rename, and forgets the old name", async () => {
    const c = await store.addConnection(connection("before"));
    await store.updateConnection(c.id, { name: "after" });
    expect((await store.getConnection("after"))?.id).toBe(c.id);
    expect(await store.getConnection("before")).toBeNull();
    await store.deleteConnection(c.id);
  });

  it("forgets a deleted connection", async () => {
    const c = await store.addConnection(connection("gone"));
    await store.deleteConnection(c.id);
    expect(await store.getConnection("gone")).toBeNull();
    expect(await store.getConnection(c.id)).toBeNull();
  });
});

describe("override caches", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("reflects writes immediately, scoped to the connection they belong to", async () => {
    const a = await store.addConnection(connection("ov-a"));
    const b = await store.addConnection(connection("ov-b"));

    expect(await store.listTableOverridesForConnection(a.id)).toEqual([]);
    expect(await store.listTableOverridesForConnection(b.id)).toEqual([]);

    await store.setTableOverride({
      connectionId: a.id,
      schema: "public",
      table: "users",
      label: "Users",
      note: null,
      hidden: false,
      displayColumn: null,
      primaryKey: null,
      searchable: true,
      defaultSort: null,
      defaultSortDir: null,
      tags: [],
    });

    expect((await store.listTableOverridesForConnection(a.id)).map((o) => o.label)).toEqual(["Users"]);
    expect(await store.listTableOverridesForConnection(b.id)).toEqual([]);

    await store.setTableOverride({
      connectionId: a.id,
      schema: "public",
      table: "users",
      label: "People",
      note: null,
      hidden: false,
      displayColumn: null,
      primaryKey: null,
      searchable: true,
      defaultSort: null,
      defaultSortDir: null,
      tags: [],
    });
    expect((await store.listTableOverridesForConnection(a.id)).map((o) => o.label)).toEqual(["People"]);

    await store.setColumnOverride({
      id: v7(),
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
      extra: { virtual: false },
    });
    expect((await store.getColumnOverrides(b.id, "public", "t")).map((o) => o.label)).toEqual(["C"]);
    expect(await store.getColumnOverrides(a.id, "public", "t")).toEqual([]);

    await store.deleteConnection(a.id);
    await store.deleteConnection(b.id);
  });
});

async function taggedNames(tags: string[]): Promise<string[]> {
  const { rows } = await store.listConnectionsPage({
    q: undefined,
    tags,
    engine: undefined,
    teamId: undefined,
    teamMemberId: undefined,
    readable: "all",
    limit: 100,
    offset: 0,
  });
  return rows.map((x) => x.name).sort();
}

describe("connection tag index", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("filters by tag, narrowing as more are added", async () => {
    const a = await store.addConnection({ ...connection("tag-a"), tags: ["billing", "prod"] });
    const b = await store.addConnection({ ...connection("tag-b"), tags: ["billing"] });
    const c = await store.addConnection({ ...connection("tag-c"), tags: [] });

    expect(await taggedNames(["billing"])).toEqual(["tag-a", "tag-b"]);
    expect(await taggedNames(["billing", "prod"])).toEqual(["tag-a"]);
    expect(await taggedNames(["nope"])).toEqual([]);
    expect(await taggedNames([])).toEqual(expect.arrayContaining(["tag-a", "tag-b", "tag-c"]));

    expect(await store.listConnectionTags()).toEqual(["billing", "prod"]);

    for (const x of [a, b, c]) await store.deleteConnection(x.id);
  });

  it("reflects tag edits and deletions immediately", async () => {
    const a = await store.addConnection({ ...connection("tag-edit"), tags: ["old"] });
    expect(await store.listConnectionTags()).toContain("old");

    await store.updateConnection(a.id, { tags: ["new"] });
    expect(await taggedNames(["old"])).toEqual([]);
    expect(await taggedNames(["new"])).toEqual(["tag-edit"]);

    await store.deleteConnection(a.id);
    expect(await store.listConnectionTags()).not.toContain("new");
  });

  it("leaves tags alone on an update that does not mention them", async () => {
    const a = await store.addConnection({ ...connection("tag-keep"), tags: ["keep"] });
    await store.updateConnection(a.id, { name: "tag-keep2" });
    expect((await store.getConnection(a.id))?.tags).toEqual(["keep"]);
    await store.deleteConnection(a.id);
  });
});
