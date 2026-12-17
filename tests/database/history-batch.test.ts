import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("history-batch");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";
process.env.LIZARD_HISTORY_FLUSH_INTERVAL = "60000";

const store = await import("@/lib/metadata/store");
const { history } = await import("@/lib/metadata");

const entry = {
  connectionId: "history-conn",
  schema: "public",
  table: "orders",
  pk: { id: 1 },
  action: "update" as const,
  data: { id: 1, value: "a" },
  actor: "user-1",
};

describe("history writes", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("batches writes and flushes them before reads", async () => {
    const first = history.save(entry);
    const second = history.save({ ...entry, data: { id: 1, value: "b" } });
    const rows = await history.list({ connectionId: entry.connectionId, schema: entry.schema, table: entry.table });
    await Promise.all([first, second]);
    expect(rows.map((r) => r.revision)).toEqual([2, 1]);
    expect(rows.map((r) => r.data).map((d) => (d as { value: string }).value)).toEqual(["b", "a"]);
  });

  it("returns the next revision when a row history was just written", async () => {
    const before = await history.revisions({
      connectionId: entry.connectionId,
      schema: entry.schema,
      table: entry.table,
      pk: entry.pk,
    });
    await history.save({ ...entry, action: "update", data: { id: 1, value: "c" } });
    const after = await history.revisions({
      connectionId: entry.connectionId,
      schema: entry.schema,
      table: entry.table,
      pk: entry.pk,
    });
    expect(after).toHaveLength(before.length + 1);
    expect(after[0]?.revision).toBe(before[0]!.revision + 1);
  });
});
