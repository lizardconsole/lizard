import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("audit-auto-prune");
process.env.LIZARD_AUDIT_READ_RETENTION_DAYS = "0";
process.env.LIZARD_AUDIT_WRITE_RETENTION_DAYS = "0";
process.env.LIZARD_AUDIT_MAX_ROWS = "5";
process.env.LIZARD_AUDIT_PRUNE_EVERY_N_WRITES = "4";
process.env.LIZARD_AUDIT_BATCH_SIZE = "1";

const store = await import("@/lib/metadata/store");
const audit = await import("@/lib/metadata/audit");

describe("audit auto prune", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("prunes from inside a batch write without deadlocking the flush", async () => {
    for (let i = 0; i < 12; i++) audit.logAudit({ action: "update", sql: `UPDATE ${i}` });

    await audit.logAudit.flush();
    expect(await audit.countAudit()).toBeLessThanOrEqual(8);
  });

  it("writes audit rows outside the caller's open transaction", async () => {
    await expect(
      store.transaction(async () => {
        audit.logAudit({ action: "rolled_back", sql: "SELECT 1" });
        await new Promise((resolve) => setTimeout(resolve, 10));
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");

    const rows = await audit.listAudit(50);
    expect(rows.some((r) => r.action === "rolled_back")).toBe(true);
  });
});
