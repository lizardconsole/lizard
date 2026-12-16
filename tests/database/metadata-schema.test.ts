import { describe, it, expect, vi } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

const postgres = !!process.env.LIZARD_TEST_POSTGRES_URL;
const SCHEMA = "custom_meta";

async function schemaUrl(schema: string): Promise<string> {
  const url = new URL(await testMetadataUrl("metadata-schema"));
  url.searchParams.set("schema", schema);
  return url.href;
}

describe.skipIf(!postgres)("metadata schema", () => {
  it("keeps every metadata table in the schema named by the url", async () => {
    process.env.LIZARD_METADATA_URL = await schemaUrl(SCHEMA);

    const db = await import("@/lib/metadata/db");
    const { statement } = await import("@/lib/metadata/statement");
    const store = await import("@/lib/metadata/store");
    await store.initMetadataDb();

    expect(db.METADATA_SCHEMA).toBe(SCHEMA);
    expect(db.CACHE_CHANNEL).toBe(`lizard_cache_${SCHEMA}`);
    const tables = await statement(
      "SELECT DISTINCT table_schema FROM information_schema.tables WHERE table_name IN ('users', 'audit_log')",
    ).all<{ table_schema: string }>();
    expect(tables.map((t) => t.table_schema)).toEqual([SCHEMA]);
  });

  it("rejects a schema name that is not a plain lowercase identifier", async () => {
    process.env.LIZARD_METADATA_URL = await schemaUrl("Bad-Schema");
    vi.resetModules();

    await expect(import("@/lib/metadata/db")).rejects.toThrow(/Invalid schema "Bad-Schema"/);
  });
});
