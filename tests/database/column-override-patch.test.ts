import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("column-override-patch");

const store = await import("@/lib/metadata/store");

const target = { connectionId: "conn-1", schema: "public", table: "orders", column: "customer_id" };

async function overridesFor(column: string) {
  const all = await store.listColumnOverrides();
  return all.filter((o) => o.connectionId === target.connectionId && o.table === target.table && o.column === column);
}

describe("patchColumnOverride", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("creates an override carrying only the patched fields", async () => {
    await store.patchColumnOverride({ ...target, patch: { label: "Customer" } });

    const [override] = await overridesFor(target.column);
    expect(override).toMatchObject({ label: "Customer", widget: null, hidden: false, readonly: false, redacted: false });
  });

  it("merges a patch into the existing override without losing other fields", async () => {
    const [before] = await overridesFor(target.column);
    await store.patchColumnOverride({ ...target, patch: { widget: "textarea", readonly: true } });
    await store.patchColumnOverride({ ...target, patch: { label: "Buyer", hiddenInGrid: true } });

    const rows = await overridesFor(target.column);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: before!.id, label: "Buyer", widget: "textarea", readonly: true, hiddenInGrid: true });
  });

  it("stores and clears select options", async () => {
    await store.patchColumnOverride({ ...target, patch: { options: ["a", { name: "b", label: "Bee" }] } });
    expect((await overridesFor(target.column))[0]?.options).toEqual(["a", { name: "b", label: "Bee" }]);

    await store.patchColumnOverride({ ...target, patch: { options: null, label: null } });
    expect((await overridesFor(target.column))[0]).toMatchObject({ options: null, label: null });
  });

  it("ignores undefined fields", async () => {
    await store.patchColumnOverride({ ...target, patch: { label: "Kept" } });
    await store.patchColumnOverride({ ...target, patch: { label: undefined, hidden: true } });

    expect((await overridesFor(target.column))[0]).toMatchObject({ label: "Kept", hidden: true });
  });

  it("edits a pattern-scoped override in place instead of shadowing it", async () => {
    const pattern = { ...target, schema: "tenant_*", column: "region" };
    await store.patchColumnOverride({ ...pattern, patch: { widget: "textarea", readonly: true } });

    await store.patchColumnOverride({ ...pattern, patch: { label: "Area" } });

    const rows = await overridesFor("region");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ schema: "tenant_*", label: "Area", widget: "textarea", readonly: true });
  });

  it("keeps different columns apart", async () => {
    await store.patchColumnOverride({ ...target, column: "status", patch: { label: "State" } });

    expect((await overridesFor("status"))[0]?.label).toBe("State");
    expect((await overridesFor(target.column))[0]?.label).toBe("Kept");
  });
});
