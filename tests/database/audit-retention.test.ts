// Retention deletes data permanently, so the tiering has to be exactly right:
// a bug here either loses the compliance trail or fails to bound the file.
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-audit-")), "meta.sqlite");
// Pinned so the assertions don't depend on whatever the deployment defaults
// happen to be, and so pruning never fires implicitly from logAudit mid-test.
process.env.LIZARD_AUDIT_READ_RETENTION_DAYS = "30";
process.env.LIZARD_AUDIT_WRITE_RETENTION_DAYS = "365";
process.env.LIZARD_AUDIT_MAX_ROWS = "0";
process.env.LIZARD_AUDIT_PRUNE_EVERY_N_WRITES = "0";

const store = await import("@/lib/metadata/store");

function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString().replace("T", " ").slice(0, 19);
}

// logAudit always stamps `now`, so ageing a row means writing created_at directly.
function seed(action: string, ageDays: number, error: string | null = null): void {
  store
    .getMetaDb()
    .prepare("INSERT INTO audit_log (actor, action, sql, error, created_at) VALUES (?, ?, ?, ?, ?)")
    .run("tester", action, "SELECT 1", error, daysAgo(ageDays));
}

function actions(): string[] {
  return (store.listAudit(500).map((r) => r.action) as string[]).sort();
}

describe("audit retention", () => {
  beforeAll(() => store.initMetadataDb());
  beforeEach(() => store.getMetaDb().exec("DELETE FROM audit_log"));

  it("keeps recent entries of every kind", () => {
    seed("query", 1);
    seed("update", 1);
    expect(store.pruneAudit()).toBe(0);
    expect(actions()).toEqual(["query", "update"]);
  });

  it("drops old reads but keeps old writes", () => {
    seed("query", 60);
    seed("query_cached", 60);
    seed("federated_query", 60);
    seed("create", 60);
    seed("update", 60);
    seed("delete", 60);
    seed("import", 60);

    expect(store.pruneAudit()).toBe(3);
    // The compliance trail — who changed what — survives the read window.
    expect(actions()).toEqual(["create", "delete", "import", "update"]);
  });

  it("keeps a failed read past the read window", () => {
    // A query that errored is the interesting case, so it follows the write
    // schedule rather than the read one.
    seed("query", 60, "permission denied");
    seed("query", 60, null);
    expect(store.pruneAudit()).toBe(1);
    expect(store.listAudit(10).map((r) => r.error)).toEqual(["permission denied"]);
  });

  it("drops writes once they pass the long window", () => {
    seed("update", 400);
    seed("update", 100);
    expect(store.pruneAudit()).toBe(1);
    expect(store.listAudit(10)).toHaveLength(1);
  });

  it("is idempotent — a second run removes nothing", () => {
    seed("query", 60);
    seed("update", 400);
    expect(store.pruneAudit()).toBe(2);
    expect(store.pruneAudit()).toBe(0);
  });

  it("does nothing on an empty log", () => {
    expect(store.pruneAudit()).toBe(0);
  });
});

// The row cap needs a different env, and config is read once at module load —
// so it lives in its own file (audit-row-cap.test.ts), which vitest gives a
// fresh module registry.
