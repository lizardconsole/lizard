import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-audit-cap-")), "meta.sqlite");
process.env.LIZARD_AUDIT_READ_RETENTION_DAYS = "0";
process.env.LIZARD_AUDIT_WRITE_RETENTION_DAYS = "0";
process.env.LIZARD_AUDIT_MAX_ROWS = "5";
process.env.LIZARD_AUDIT_PRUNE_EVERY_N_WRITES = "0";

const store = await import("@/lib/metadata/store");

describe("audit row cap", () => {
  beforeAll(() => store.initMetadataDb());
  beforeEach(() => store.getMetaDb().exec("DELETE FROM audit_log"));

  it("evicts the oldest entries beyond the cap, regardless of age or action", () => {
    for (let i = 0; i < 20; i++) store.logAudit({ action: "query", sql: `SELECT ${i}` });
    for (let i = 0; i < 3; i++) store.logAudit({ action: "update", sql: `UPDATE ${i}` });

    expect(store.pruneAudit()).toBe(18);
    const kept = store.listAudit(50);
    expect(kept).toHaveLength(5);
    expect(kept.map((r) => r.sql)).toEqual(["UPDATE 2", "UPDATE 1", "UPDATE 0", "SELECT 19", "SELECT 18"]);
  });

  it("leaves a log already under the cap alone", () => {
    for (let i = 0; i < 3; i++) store.logAudit({ action: "query" });
    expect(store.pruneAudit()).toBe(0);
    expect(store.listAudit(50)).toHaveLength(3);
  });

  it("is idempotent at exactly the cap", () => {
    for (let i = 0; i < 5; i++) store.logAudit({ action: "query" });
    expect(store.pruneAudit()).toBe(0);
    expect(store.pruneAudit()).toBe(0);
    expect(store.listAudit(50)).toHaveLength(5);
  });
});
