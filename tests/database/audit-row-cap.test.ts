import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("audit-cap");
process.env.LIZARD_AUDIT_READ_RETENTION_DAYS = "0";
process.env.LIZARD_AUDIT_WRITE_RETENTION_DAYS = "0";
process.env.LIZARD_AUDIT_MAX_ROWS = "5";
process.env.LIZARD_AUDIT_PRUNE_EVERY_N_WRITES = "0";

const store = await import("@/lib/metadata/store");
const audit = await import("@/lib/metadata/audit");

describe("audit row cap", () => {
  beforeAll(async () => await store.initMetadataDb());
  beforeEach(async () => {
    await store.statement("DELETE FROM audit_log").run();
  });

  it("evicts the oldest successful reads beyond the cap and keeps older writes and errors", async () => {
    for (let i = 0; i < 2; i++) audit.logAudit({ action: "update", sql: `UPDATE ${i}` });
    audit.logAudit({ action: "query", sql: "SELECT broken", error: "syntax error" });
    for (let i = 0; i < 20; i++) audit.logAudit({ action: "query", sql: `SELECT ${i}` });

    expect(await audit.pruneAudit()).toBe(18);
    const kept = await audit.listAudit(50);
    expect(kept.map((r) => r.sql)).toEqual(["SELECT 19", "SELECT 18", "SELECT broken", "UPDATE 1", "UPDATE 0"]);
  });

  it("never evicts writes, even when they alone exceed the cap", async () => {
    for (let i = 0; i < 8; i++) audit.logAudit({ action: "update" });
    expect(await audit.pruneAudit()).toBe(0);
    expect(await audit.listAudit(50)).toHaveLength(8);
  });

  it("leaves a log already under the cap alone", async () => {
    for (let i = 0; i < 3; i++) audit.logAudit({ action: "query" });
    expect(await audit.pruneAudit()).toBe(0);
    expect(await audit.listAudit(50)).toHaveLength(3);
  });

  it("is idempotent at exactly the cap", async () => {
    for (let i = 0; i < 5; i++) audit.logAudit({ action: "query" });
    expect(await audit.pruneAudit()).toBe(0);
    expect(await audit.pruneAudit()).toBe(0);
    expect(await audit.listAudit(50)).toHaveLength(5);
  });
});
