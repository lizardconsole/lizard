import { describe, it, expect, beforeAll } from "vitest";
import type { ColumnOverridePatchInput } from "@/lib/types";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("column-override-patch");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");

let target: Omit<ColumnOverridePatchInput, "patch">;

async function overridesFor(column: string) {
  const all = await store.listColumnOverridesForConnection(target.connectionId);
  return all.filter((o) => o.table === target.table && o.column === column);
}

function patch(input: ColumnOverridePatchInput) {
  return store.patchColumnOverride(input);
}

describe("patchColumnOverride", () => {
  beforeAll(async () => {
    await store.initMetadataDb();
    const conn = await store.addConnection({
      name: "override_patch",
      engine: "postgres",
      host: "localhost",
      port: 5432,
      database: "shop",
      readUser: "user",
      readPassword: "password",
      writeUser: null,
      writePassword: null,
      ssl: false,
      allowedSchemas: null,
      options: null,
    });
    target = { connectionId: conn.id, schema: "public", table: "orders", column: "customer_id" };
  });

  it("creates an override carrying only the patched fields", async () => {
    await patch({ ...target, patch: { label: "Customer" } });

    const [override] = await overridesFor(target.column);
    expect(override).toMatchObject({
      schema: "public",
      label: "Customer",
      widget: null,
      hidden: false,
      readonly: false,
      redacted: false,
    });
  });

  it("merges a patch into the existing override without losing other fields", async () => {
    const [before] = await overridesFor(target.column);
    await patch({ ...target, patch: { widget: "textarea", readonly: true } });
    await patch({ ...target, patch: { label: "Buyer", hiddenInGrid: true } });

    const rows = await overridesFor(target.column);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: before!.id, label: "Buyer", widget: "textarea", readonly: true, hiddenInGrid: true });
  });

  it("stores and clears select options", async () => {
    await patch({ ...target, patch: { options: ["a", { name: "b", label: "Bee" }] } });
    expect((await overridesFor(target.column))[0]?.options).toEqual(["a", { name: "b", label: "Bee" }]);

    await patch({ ...target, patch: { options: null, label: null } });
    expect((await overridesFor(target.column))[0]).toMatchObject({ options: null, label: null });
  });

  it("ignores undefined fields", async () => {
    await patch({ ...target, patch: { label: "Kept" } });
    await patch({ ...target, patch: { label: undefined, hidden: true } });

    expect((await overridesFor(target.column))[0]).toMatchObject({ label: "Kept", hidden: true });
  });

  it("edits a pattern-scoped override in place instead of shadowing it", async () => {
    const pattern = { ...target, schema: "tenant_*", column: "region" };
    await patch({ ...pattern, patch: { widget: "textarea", readonly: true } });

    await patch({ ...pattern, patch: { label: "Area" } });

    const rows = await overridesFor("region");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ schema: "tenant_*", label: "Area", widget: "textarea", readonly: true });
  });

  it("keeps different columns apart", async () => {
    await patch({ ...target, column: "status", patch: { label: "State" } });

    expect((await overridesFor("status"))[0]?.label).toBe("State");
    expect((await overridesFor(target.column))[0]?.label).toBe("Kept");
  });
});
