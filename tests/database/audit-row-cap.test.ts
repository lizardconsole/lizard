import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("audit-cap");
process.env.LIZARD_AUDIT_READ_RETENTION_DAYS = "0";
process.env.LIZARD_AUDIT_WRITE_RETENTION_DAYS = "0";
process.env.LIZARD_AUDIT_MAX_ROWS = "5";
process.env.LIZARD_AUDIT_PRUNE_EVERY_N_WRITES = "0";

const store = await import("@/lib/metadata/store");

describe("audit row cap", () => {
  beforeAll(async () => await store.initMetadataDb());
  beforeEach(async () => {
    await store.statement("DELETE FROM audit_log").run();
  });

  it("evicts the oldest entries beyond the cap, regardless of age or action", async () => {
    for (let i = 0; i < 20; i++) store.logAudit({ action: "query", sql: `SELECT ${i}` });
    for (let i = 0; i < 3; i++) store.logAudit({ action: "update", sql: `UPDATE ${i}` });

    expect(await store.pruneAudit()).toBe(18);
    const kept = await store.listAudit(50);
    expect(kept).toHaveLength(5);
    expect(kept.map((r) => r.sql)).toEqual(["UPDATE 2", "UPDATE 1", "UPDATE 0", "SELECT 19", "SELECT 18"]);
  });

  it("leaves a log already under the cap alone", async () => {
    for (let i = 0; i < 3; i++) store.logAudit({ action: "query" });
    expect(await store.pruneAudit()).toBe(0);
    expect(await store.listAudit(50)).toHaveLength(3);
  });

  it("is idempotent at exactly the cap", async () => {
    for (let i = 0; i < 5; i++) store.logAudit({ action: "query" });
    expect(await store.pruneAudit()).toBe(0);
    expect(await store.pruneAudit()).toBe(0);
    expect(await store.listAudit(50)).toHaveLength(5);
  });
});
