import { describe, it, expect, beforeAll } from "vitest";
import { gunzipSync, gzipSync } from "node:zlib";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("backup");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");
const { toStream: backupStream } = await import("@/lib/backup/export");
const { restoreBackup } = await import("@/lib/backup/restore");
const { listBackupTables } = await import("@/lib/backup/schema");

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  return Buffer.from(await new Response(stream).arrayBuffer());
}

function toStream(buffer: Buffer): ReadableStream<Uint8Array> {
  return new Response(new Uint8Array(buffer)).body!;
}

describe("backup", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("discovers tables without sessions and migration bookkeeping", async () => {
    const tables = await listBackupTables();
    expect(tables).toContain("users");
    expect(tables).toContain("dashboards");
    expect(tables).not.toContain("sessions");
    expect(tables).not.toContain("kysely_migration");
    expect(tables.indexOf("users")).toBeLessThan(tables.indexOf("team_members"));
    expect(tables.indexOf("dashboards")).toBeLessThan(tables.indexOf("panels"));
  });

  it("exports gzipped ndjson with one [table, row] array per line", async () => {
    const user = await auth.createUser({ email: "backup@corp.com", password: "pw12345678", role: "user" });
    await store.addDashboard({ name: "Backed up", ownerId: user.id, shared: true });

    const lines = gunzipSync(await readAll(backupStream(new AbortController().signal)))
      .toString()
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as [string, Record<string, unknown>]);

    expect(lines.some(([table, row]) => table === "users" && row.email === "backup@corp.com")).toBe(true);
    expect(lines.some(([table, row]) => table === "dashboards" && row.name === "Backed up")).toBe(true);
    expect(lines.every((l) => Array.isArray(l) && l.length === 2 && typeof l[0] === "string" && typeof l[1] === "object")).toBe(true);
  });

  it("skips existing rows and malformed lines, inserts the rest", async () => {
    const exported = await readAll(backupStream(new AbortController().signal));
    const again = await restoreBackup(toStream(exported), new AbortController().signal);
    expect(again.inserted).toBe(0);
    expect(again.skipped).toBeGreaterThan(0);

    const lines = [
      JSON.stringify(["tags", { name: "restored-tag" }]),
      "not json",
      JSON.stringify(["no_such_table", { a: 1 }]),
      JSON.stringify(["tags", { no_such_column: 1 }]),
      JSON.stringify(["tags", { 'x"; DROP TABLE users; --': 1 }]),
    ];
    const result = await restoreBackup(toStream(gzipSync(lines.join("\n") + "\n")), new AbortController().signal);
    expect(result.inserted).toBe(1);
    expect(result.skipped).toBe(4);
    expect(result.tables.tags).toBe(1);
    expect((await listBackupTables()).includes("users")).toBe(true);
  });

  it("rejects a truncated backup file", async () => {
    const whole = await readAll(backupStream(new AbortController().signal));
    const truncated = whole.subarray(0, Math.floor(whole.length / 2));
    await expect(restoreBackup(toStream(truncated), new AbortController().signal)).rejects.toThrow(/incomplete/);
  });

  it("exports consistently while rows are being written", async () => {
    const user = await auth.createUser({ email: "concurrent@corp.com", password: "pw12345678", role: "user" });
    const exporting = readAll(backupStream(new AbortController().signal));
    for (let i = 0; i < 20; i++) await store.addDashboard({ name: `Concurrent ${i}`, ownerId: user.id, shared: true });
    const rows = gunzipSync(await exporting)
      .toString()
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as [string, Record<string, unknown>]);
    const ids = rows.filter(([table]) => table === "dashboards").map(([, row]) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("rejects input that is not gzip", async () => {
    await expect(restoreBackup(toStream(Buffer.from("plain text\n")), new AbortController().signal)).rejects.toThrow(/gzip/);
  });
});
