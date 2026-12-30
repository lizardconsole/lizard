import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("transaction-batch");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const { BatchedTransaction, inTransaction } = await import("@/lib/metadata/transaction");

describe("BatchedTransaction", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("runs queued writes in one transaction and resolves them with their results", async () => {
    const trx = new BatchedTransaction({ name: "test-batch", interval: 20 });
    const writes = [1, 2, 3].map((i) =>
      trx.run(async () => {
        expect(inTransaction()).toBe(true);
        await store
          .statement(
            "INSERT INTO user_prefs (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value=excluded.value",
          )
          .run(`batch-user-${i}`, "theme", JSON.stringify("dark"));
        return i * 10;
      }),
    );
    expect(trx.pending).toBe(3);
    expect(await Promise.all(writes)).toEqual([10, 20, 30]);

    const rows = await store.statement("SELECT user_id FROM user_prefs WHERE key = ?").all("theme");
    expect(rows.map((r) => r.user_id).sort()).toEqual(["batch-user-1", "batch-user-2", "batch-user-3"]);
  });

  it("isolates a failing write from the rest of the batch", async () => {
    const trx = new BatchedTransaction({ name: "test-isolation", interval: 60_000 });
    const ok1 = trx.run(() =>
      store.statement("INSERT INTO user_prefs (user_id, key, value) VALUES (?, ?, ?)").run("iso-ok-1", "theme", JSON.stringify("dark")),
    );
    const bad = trx.run(async () => {
      await store
        .statement("INSERT INTO user_prefs (user_id, key, value) VALUES (?, ?, ?)")
        .run("iso-bad", "theme", JSON.stringify("dark"));
      throw new Error("boom");
    });
    const ok2 = trx.run(() =>
      store.statement("INSERT INTO user_prefs (user_id, key, value) VALUES (?, ?, ?)").run("iso-ok-2", "theme", JSON.stringify("dark")),
    );
    const results = Promise.allSettled([ok1, bad, ok2]);
    await trx.commit();
    expect((await results).map((r) => r.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
    const rows = await store
      .statement("SELECT user_id FROM user_prefs WHERE key = ? AND user_id IN (?, ?, ?)")
      .all("theme", "iso-ok-1", "iso-bad", "iso-ok-2");
    expect(rows.map((r) => r.user_id).sort()).toEqual(["iso-ok-1", "iso-ok-2"]);
  });

  it("commits queued writes immediately on demand", async () => {
    const trx = new BatchedTransaction({ name: "test-commit", interval: 60_000 });
    const first = trx.run(async () => {
      await store
        .statement("INSERT INTO user_prefs (user_id, key, value) VALUES (?, ?, ?)")
        .run("commit-user", "theme", JSON.stringify("light"));
      return "saved";
    });
    expect(trx.pending).toBe(1);
    await trx.commit();
    expect(await first).toBe("saved");
    expect(trx.pending).toBe(0);
  });

  it("uses the surrounding transaction instead of queueing", async () => {
    const trx = new BatchedTransaction({ name: "test-nested", interval: 60_000 });
    const result = await store.transaction(() =>
      trx.run(async () => {
        expect(inTransaction()).toBe(true);
        return "inline";
      }),
    );
    expect(result).toBe("inline");
    expect(trx.pending).toBe(0);
  });
});
