import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("audit");
process.env.LIZARD_AUDIT_READ_RETENTION_DAYS = "30";
process.env.LIZARD_AUDIT_WRITE_RETENTION_DAYS = "365";
process.env.LIZARD_AUDIT_MAX_ROWS = "0";
process.env.LIZARD_AUDIT_PRUNE_EVERY_N_WRITES = "0";

const store = await import("@/lib/metadata/store");
const audit = await import("@/lib/metadata/audit");

function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString().replace("T", " ").slice(0, 19);
}

async function seed(action: string, ageDays: number, error: string | null = null): Promise<void> {
  await store
    .statement("INSERT INTO audit_log (actor, action, sql, error, created_at) VALUES (?, ?, ?, ?, ?)")
    .run("tester", action, "SELECT 1", error, daysAgo(ageDays));
}

async function actions(): Promise<string[]> {
  return ((await audit.listAudit(500)).map((r) => r.action) as string[]).sort();
}

describe("audit retention", () => {
  beforeAll(async () => await store.initMetadataDb());
  beforeEach(async () => {
    await store.statement("DELETE FROM audit_log").run();
  });

  it("keeps recent entries of every kind", async () => {
    await seed("query", 1);
    await seed("update", 1);
    expect(await audit.pruneAudit()).toBe(0);
    expect(await actions()).toEqual(["query", "update"]);
  });

  it("drops old reads but keeps old writes", async () => {
    await seed("query", 60);
    await seed("query_cached", 60);
    await seed("federated_query", 60);
    await seed("create", 60);
    await seed("update", 60);
    await seed("delete", 60);
    await seed("import", 60);

    expect(await audit.pruneAudit()).toBe(3);
    expect(await actions()).toEqual(["create", "delete", "import", "update"]);
  });

  it("keeps a failed read past the read window", async () => {
    await seed("query", 60, "permission denied");
    await seed("query", 60, null);
    expect(await audit.pruneAudit()).toBe(1);
    expect((await audit.listAudit(10)).map((r) => r.error)).toEqual(["permission denied"]);
  });

  it("drops writes once they pass the long window", async () => {
    await seed("update", 400);
    await seed("update", 100);
    expect(await audit.pruneAudit()).toBe(1);
    expect(await audit.listAudit(10)).toHaveLength(1);
  });

  it("is idempotent — a second run removes nothing", async () => {
    await seed("query", 60);
    await seed("update", 400);
    expect(await audit.pruneAudit()).toBe(2);
    expect(await audit.pruneAudit()).toBe(0);
  });

  it("does nothing on an empty log", async () => {
    expect(await audit.pruneAudit()).toBe(0);
  });
});
