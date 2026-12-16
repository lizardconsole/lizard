import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("statement-placeholders");

const { statement } = await import("@/lib/metadata/statement");
const store = await import("@/lib/metadata/store");

interface Echo {
  literal: string;
  value: string;
}

describe("statement placeholders", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("ignores question marks inside string literals", async () => {
    const row = await statement("SELECT 'what?' AS literal, CAST(? AS TEXT) AS value").get<Echo>("bound");
    expect(row).toEqual({ literal: "what?", value: "bound" });
  });

  it("ignores question marks inside comments", async () => {
    const row = await statement("SELECT 'a' AS literal, /* really? */ CAST(? AS TEXT) AS value -- and this?").get<Echo>("bound");
    expect(row).toEqual({ literal: "a", value: "bound" });
  });

  it("still rejects a parameter count mismatch", async () => {
    await expect(statement("SELECT ? AS a, ? AS b").get("only-one")).rejects.toThrow(/expects 2 parameters/);
  });
});
