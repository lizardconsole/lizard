import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { v7 } from "@/lib/uuid";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-cleanup-")), "meta.sqlite");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");

describe("metadata cleanup and reset", () => {
  beforeAll(() => store.initMetadataDb());

  it("calculates cleanup stats and cleans user preferences in global scope", () => {
    const user = auth.createUser({ email: "cleanuser@corp.com", password: "pw12345678", role: "admin" });

    store.setUserPref(user.id, "theme", "dark");
    store.setUserPref(user.id, "editor.fontSize", 14);

    const statsBefore = store.getConnectionCleanupStats(undefined, user.id);
    expect(statsBefore.userPrefsCount).toBeGreaterThanOrEqual(2);

    const result = store.cleanMetadata({
      scope: "global",
      userId: user.id,
      target: "currentUser",
      userPrefs: true,
    });

    expect(result.cleaned.userPrefs).toBeGreaterThanOrEqual(2);
    expect(store.getUserPref(user.id, "theme")).toBeNull();

    const statsAfter = store.getConnectionCleanupStats(undefined, user.id);
    expect(statsAfter.userPrefsCount).toBe(0);
  });

  it("resets a connection with labels, tags, overrides, preferences, and virtual FKs", () => {
    const user = auth.createUser({ email: "admin2@corp.com", password: "pw12345678", role: "admin" });

    const c1 = store.addConnection({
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
    store.setTableOverride({
      connectionId: c1.id,
      schema: "public",
      table: "users",
      label: "User Accounts",
      hidden: true,
      note: "Internal accounts",
    } as unknown as import("@/lib/types").TableOverride);

    store.setColumnOverride({
      id: v7(),
      connectionId: c1.id,
      schema: "public",
      table: "users",
      column: "email",
      label: "Primary Email",
      help: "Work email address",
    } as unknown as import("@/lib/types").ColumnOverride);

    // Add virtual FK
    store.addVirtualFk({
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
    store.setUserConnPref(user.id, c1.id, "lastTable", "users");
    store.setUserTablePref(user.id, c1.id, "public", "users", "sort", { sort: "email", sortDir: "asc" });
    store.setUserColumnPref(user.id, c1.id, "public", "users", "email", true);

    // Add saved view and comment
    store.addSavedView({
      ownerId: user.id,
      shared: true,
      connectionId: c1.id,
      schema: "public",
      table: "users",
      name: "Active Users",
      config: { filterSet: { combinator: "and", conditions: [] } },
    });

    store.addRecordComment({
      authorId: user.id,
      authorName: "Admin",
      connectionId: c1.id,
      schema: "public",
      table: "users",
      pkKey: "id=1",
      body: "Important customer",
    });

    // Verify stats show customizations
    const statsBefore = store.getConnectionCleanupStats(c1.id, user.id);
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
    const result = store.cleanMetadata({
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
    const connAfter = store.getConnection(c1.id);
    expect(connAfter?.label).toBe("reset_db");
    expect(connAfter?.description).toBeNull();
    expect(connAfter?.tags).toEqual([]);

    expect(store.getTableOverride(c1.id, "public", "users")).toBeNull();
    expect(store.getColumnOverrides(c1.id, "public", "users")).toEqual([]);
    expect(store.listVirtualFksForConnection(c1.id)).toEqual([]);
    expect(store.listSavedViews(user.id, c1.id, "public", "users")).toEqual([]);
    expect(store.listRecordComments(c1.id, "public", "users", "id=1")).toEqual([]);

    const statsAfter = store.getConnectionCleanupStats(c1.id, user.id);
    expect(statsAfter.hasLabel).toBe(false);
    expect(statsAfter.hasDescription).toBe(false);
    expect(statsAfter.connectionTagsCount).toBe(0);
    expect(statsAfter.tableOverridesCount).toBe(0);
    expect(statsAfter.columnOverridesCount).toBe(0);
    expect(statsAfter.virtualFksCount).toBe(0);
    expect(statsAfter.savedViewsCount).toBe(0);
    expect(statsAfter.commentsCount).toBe(0);
  });

  it("cleans multiple connections at once", () => {
    const cA = store.addConnection({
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

    const cB = store.addConnection({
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

    const stats = store.getConnectionCleanupStats([cA.id, cB.id]);
    expect(stats.connectionTagsCount).toBe(2);
    expect(stats.hasLabel).toBe(true);

    const result = store.cleanMetadata({
      scope: "connection",
      connectionIds: [cA.id, cB.id],
      labels: true,
      tags: true,
    });

    expect(result.totalCount).toBeGreaterThanOrEqual(4);
    expect(store.getConnection(cA.id)?.label).toBe("conn_a");
    expect(store.getConnection(cB.id)?.label).toBe("conn_b");
  });

  it("validates input options using Zod schema", () => {
    expect(() => {
      store.cleanMetadata({
        // @ts-expect-error invalid scope
        scope: "invalid-scope",
      });
    }).toThrow();
  });
});
