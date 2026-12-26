process.env.LIZARD_PREFS_FLUSH_INTERVAL = "1";
import { describe, it, expect, beforeAll } from "vitest";
import { v7 } from "@/lib/uuid";
import { testMetadataUrl } from "../support/metadata-url";
import { createAdmin } from "../support/admin-user";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("cleanup");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const prefs = await import("@/lib/metadata/prefs");

describe("metadata cleanup and reset", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("calculates cleanup stats and cleans user preferences in global scope", async () => {
    const user = await createAdmin({ email: "cleanuser@corp.com", password: "pw12345678" });

    await prefs.setUserPrefs(user.id, [
      { key: "theme", value: "dark" },
      { key: "editor.fontSize", value: 14 },
    ]);

    const statsBefore = await store.getConnectionCleanupStats(undefined, user.id);
    expect(statsBefore.userPrefsCount).toBeGreaterThanOrEqual(2);

    const result = await store.cleanMetadata({
      scope: "global",
      userId: user.id,
      target: "currentUser",
      userPrefs: true,
    });

    expect(result.cleaned.userPrefs).toBeGreaterThanOrEqual(2);
    expect(await prefs.getUserPrefs(user.id, ["theme"])).toEqual([undefined]);

    const statsAfter = await store.getConnectionCleanupStats(undefined, user.id);
    expect(statsAfter.userPrefsCount).toBe(0);
  });

  it("resets a connection with labels, tags, overrides, preferences, and virtual FKs", async () => {
    const user = await createAdmin({ email: "admin2@corp.com", password: "pw12345678" });

    const c1 = await store.addConnection({
      name: "reset_db",
      label: "Custom DB Label",
      description: "A customized database connection",
      engine: "postgres",
      host: "localhost",
      port: 5432,
      database: "mydb",
      readUser: "user",
      readPassword: "password",
      writeUser: null,
      writePassword: null,
      ssl: false,
      allowedSchemas: null,
      options: null,
      tags: ["production", "v1"],
    });

    // Add table and column overrides
    await store.setTableOverride({
      connectionId: c1.id,
      schema: "public",
      table: "users",
      label: "User Accounts",
      hidden: true,
      note: "Internal accounts",
    } as unknown as import("@/lib/types").TableOverride);

    await store.setColumnOverride({
      id: v7(),
      connectionId: c1.id,
      schema: "public",
      table: "users",
      column: "email",
      label: "Primary Email",
      help: "Work email address",
    } as unknown as import("@/lib/types").ColumnOverride);

    // Add virtual FK
    await store.addVirtualFk({
      fromConnection: c1.id,
      fromSchema: "public",
      fromTable: "orders",
      toConnection: c1.id,
      toSchema: "public",
      toTable: "users",
      pairs: [{ from: "user_id", to: "id" }],
      constants: [],
      label: "User Orders",
      joinHint: null,
    });

    // Add user connection prefs
    await prefs.setUserConnPrefs(user.id, c1.id, [{ key: "lastTable", value: "users" }]);
    const usersTable = { connectionId: c1.id, schema: "public", table: "users" };
    await prefs.setUserTablePrefs(user.id, usersTable, [{ key: "sort", value: { sort: "email", sortDir: "asc" } }]);
    await prefs.setUserColumnPrefs(user.id, usersTable, [{ column: "email", hidden: true }]);

    // Add saved view and comment
    await store.addSavedView({
      ownerId: user.id,
      shared: true,
      connectionId: c1.id,
      schema: "public",
      table: "users",
      name: "Active Users",
      config: { filterSet: { combinator: "and", conditions: [] } },
    });

    await store.addRecordComment({
      authorId: user.id,
      authorName: "Admin",
      connectionId: c1.id,
      schema: "public",
      table: "users",
      pkKey: "id=1",
      body: "Important customer",
    });

    // Verify stats show customizations
    const statsBefore = await store.getConnectionCleanupStats(c1.id, user.id);
    expect(statsBefore.hasLabel).toBe(true);
    expect(statsBefore.hasDescription).toBe(true);
    expect(statsBefore.connectionTagsCount).toBe(2);
    expect(statsBefore.tableOverridesCount).toBe(1);
    expect(statsBefore.columnOverridesCount).toBe(1);
    expect(statsBefore.virtualFksCount).toBe(1);
    expect(statsBefore.savedViewsCount).toBe(1);
    expect(statsBefore.commentsCount).toBe(1);
    expect(statsBefore.userConnPrefsCount + statsBefore.userTablePrefsCount + statsBefore.userColumnPrefsCount).toBe(3);

    // Execute cleanup
    const result = await store.cleanMetadata({
      scope: "connection",
      connectionId: c1.id,
      userId: user.id,
      target: "allUsers",
      labels: true,
      tags: true,
      preferences: true,
      overrides: true,
      virtualFks: true,
      savedViews: true,
      comments: true,
    });

    expect(result.totalCount).toBeGreaterThanOrEqual(10);

    // Verify connection is returned to brand new state
    const connAfter = await store.getConnection(c1.id);
    expect(connAfter?.label).toBe("reset_db");
    expect(connAfter?.description).toBeNull();
    expect(connAfter?.tags).toEqual([]);

    expect(await store.getTableOverride(c1.id, "public", "users")).toBeNull();
    expect(await store.getColumnOverrides(c1.id, "public", "users")).toEqual([]);
    expect(await store.listVirtualFksForConnection(c1.id)).toEqual([]);
    expect(await store.listSavedViews(user.id, c1.id, "public", "users")).toEqual([]);
    expect(await store.listRecordComments(c1.id, "public", "users", "id=1")).toEqual([]);

    const statsAfter = await store.getConnectionCleanupStats(c1.id, user.id);
    expect(statsAfter.hasLabel).toBe(false);
    expect(statsAfter.hasDescription).toBe(false);
    expect(statsAfter.connectionTagsCount).toBe(0);
    expect(statsAfter.tableOverridesCount).toBe(0);
    expect(statsAfter.columnOverridesCount).toBe(0);
    expect(statsAfter.virtualFksCount).toBe(0);
    expect(statsAfter.savedViewsCount).toBe(0);
    expect(statsAfter.commentsCount).toBe(0);
  });

  it("cleans multiple connections at once", async () => {
    const cA = await store.addConnection({
      name: "conn_a",
      label: "Label A",
      engine: "postgres",
      host: "localhost",
      port: 5432,
      database: "db_a",
      readUser: "u",
      readPassword: "p",
      writeUser: null,
      writePassword: null,
      ssl: false,
      allowedSchemas: null,
      options: null,
      tags: ["multi-tag"],
    });

    const cB = await store.addConnection({
      name: "conn_b",
      label: "Label B",
      engine: "postgres",
      host: "localhost",
      port: 5432,
      database: "db_b",
      readUser: "u",
      readPassword: "p",
      writeUser: null,
      writePassword: null,
      ssl: false,
      allowedSchemas: null,
      options: null,
      tags: ["multi-tag"],
    });

    const stats = await store.getConnectionCleanupStats([cA.id, cB.id]);
    expect(stats.connectionTagsCount).toBe(2);
    expect(stats.hasLabel).toBe(true);

    const result = await store.cleanMetadata({
      scope: "connection",
      connectionIds: [cA.id, cB.id],
      labels: true,
      tags: true,
    });

    expect(result.totalCount).toBeGreaterThanOrEqual(4);
    expect((await store.getConnection(cA.id))?.label).toBe("conn_a");
    expect((await store.getConnection(cB.id))?.label).toBe("conn_b");
  });

  it("validates input options using Zod schema", async () => {
    await expect(
      store.cleanMetadata({
        // @ts-expect-error invalid scope
        scope: "invalid-scope",
      }),
    ).rejects.toThrow();
  });
});
