import { describe, it, expect, beforeAll } from "vitest";
import { gunzipSync, gzipSync } from "node:zlib";
import { testMetadataUrl } from "../support/metadata-url";
import { createAdmin } from "../support/admin-user";
import type { BlockSpec, ConnectionInput } from "@/lib/types";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("backup");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const dashboard = await import("@/lib/metadata/dashboard");
const auth = await import("@/lib/auth/store");
const { toStream: backupStream } = await import("@/lib/backup/export");
const { restoreBackup, MAX_LINE_CHARS } = await import("@/lib/backup/restore");
const { listBackupTables } = await import("@/lib/backup/schema");
const { statement } = await import("@/lib/metadata/statement");
const { toDashboardExport } = await import("@/lib/dashboard-export");
const { v7 } = await import("@/lib/uuid");

type Entry = [string, Record<string, unknown>];

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  return Buffer.from(await new Response(stream).arrayBuffer());
}

function toStream(buffer: Buffer): ReadableStream<Uint8Array> {
  return new Response(new Uint8Array(buffer)).body!;
}

function restore(buffer: Buffer) {
  return restoreBackup(toStream(buffer), new AbortController().signal);
}

async function exportBackup(): Promise<Buffer> {
  return readAll(backupStream(new AbortController().signal));
}

function entriesOf(backup: Buffer): Entry[] {
  return gunzipSync(backup)
    .toString()
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Entry);
}

function pack(entries: unknown[]): Buffer {
  return gzipSync(entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}

async function dump(): Promise<Record<string, string[]>> {
  const result: Record<string, string[]> = {};
  for (const table of await listBackupTables()) {
    const rows = await statement(`SELECT * FROM "${table}"`).all();
    result[table] = rows.map((row) => JSON.stringify(row)).sort();
  }
  return result;
}

function connection(name: string): ConnectionInput {
  return {
    name,
    engine: "postgres",
    host: "localhost",
    port: 5432,
    database: "d",
    readUser: "u",
    readPassword: "secret",
    writeUser: "w",
    writePassword: "secret-w",
    ssl: false,
    allowedSchemas: null,
    options: null,
    disabled: false,
  };
}

const PANEL_SPEC: BlockSpec = {
  query: { target: "single", sql: "SELECT 1", dialect: "postgres" },
  view: { kind: "table" },
};

async function seed(): Promise<void> {
  const owner = await createAdmin({ email: "owner@corp.com", password: "pw12345678" });
  const member = await auth.createUser({ email: "member@corp.com", password: "pw12345678" });
  const team = await auth.createTeam({ name: "Platform", tags: ["infra"] }, owner.id);
  await auth.addTeamMember(team.id, member.id, "editor");
  const conn = await store.addConnection(connection("main_db"));
  for (let i = 0; i < 4; i++) {
    const dash = await dashboard.addDashboard({
      name: `Dashboard ${i}`,
      ownerId: owner.id,
      tags: ["ops", `team-${i}`],
      panels: [0, 1, 2].map((p) => ({
        id: v7(),
        title: `Panel ${i}.${p}`,
        connections: [conn.id],
        spec: PANEL_SPEC,
        x: 0,
        y: p * 8,
        w: 6,
        h: 8,
      })),
    });
    const full = (await dashboard.getDashboard(dash.id))!;
    await dashboard.addDashboardVersion(dash.id, owner.id, toDashboardExport(full, new Map([[conn.id, conn.name]])));
    await dashboard.setDashboardPinned(member.id, dash.id, i % 2 === 0);
  }
}

describe("backup", () => {
  beforeAll(async () => {
    await store.initMetadataDb();
    await seed();
  });

  it("discovers tables without sessions, preferences and migration bookkeeping, parents before children", async () => {
    const tables = await listBackupTables();
    expect(tables).toContain("users");
    expect(tables).toContain("dashboards");
    expect(tables).not.toContain("sessions");
    expect(tables).not.toContain("kysely_migration");
    for (const prefs of ["user_prefs", "user_conn_prefs", "user_table_prefs", "user_column_prefs"]) expect(tables).not.toContain(prefs);
    expect(tables.indexOf("users")).toBeLessThan(tables.indexOf("team_members"));
    expect(tables.indexOf("dashboards")).toBeLessThan(tables.indexOf("panels"));
  });

  it("exports [table, row] entries followed by a manifest that matches the data", async () => {
    const entries = entriesOf(await exportBackup());
    const manifest = entries.at(-1)!;
    expect(manifest[0]).toBe("$manifest");

    const counts: Record<string, number> = {};
    for (const [table] of entries.slice(0, -1)) counts[table] = (counts[table] ?? 0) + 1;
    for (const table of await listBackupTables()) expect(manifest[1][table]).toBe(counts[table] ?? 0);
    expect(counts.dashboards).toBe(4);
    expect(counts.panels).toBe(12);
  });

  it("restores exactly what was exported, replacing everything else", async () => {
    const before = await dump();
    const backup = await exportBackup();

    const extra = (await auth.getUserByEmail("owner@corp.com"))!;
    await dashboard.addDashboard({ name: "Added after the backup", ownerId: extra.id, tags: ["late"] });
    await statement("UPDATE dashboards SET name = ? WHERE name = ?").run("Renamed after the backup", "Dashboard 0");
    await statement("DELETE FROM dashboards WHERE name = ?").run("Dashboard 1");
    await auth.createSession(extra.id, "password");
    expect(await dump()).not.toEqual(before);

    const result = await restore(backup);

    expect(await dump()).toEqual(before);
    expect(result.tables.dashboards).toBe(4);
    expect(result.total).toBe(Object.values(before).reduce((sum, rows) => sum + rows.length, 0));
    expect((await statement("SELECT COUNT(*) AS n FROM sessions").get<{ n: number }>())?.n).toBe(0);
  });

  it("lets new rows get fresh ids after a restore", async () => {
    await restore(await exportBackup());
    const owner = (await auth.getUserByEmail("owner@corp.com"))!;
    const dash = await dashboard.addDashboard({ name: "After restore", ownerId: owner.id, tags: ["brand-new-tag"] });
    await dashboard.addDashboardVersion(dash.id, owner.id, toDashboardExport((await dashboard.getDashboard(dash.id))!, new Map()));
    const versions = await statement("SELECT COUNT(*) AS n FROM dashboard_versions WHERE dashboard_id = ?").get<{ n: number }>(dash.id);
    expect(versions?.n).toBe(1);
  });

  it("keeps connection passwords exactly as stored", async () => {
    const before = await statement("SELECT read_password, write_password FROM connections WHERE name = ?").get("main_db");
    await restore(await exportBackup());
    expect(await statement("SELECT read_password, write_password FROM connections WHERE name = ?").get("main_db")).toEqual(before);
  });

  it("ignores tables and columns this version doesn't have, restores the rest, and reports what it ignored", async () => {
    const before = await dump();
    const data = entriesOf(await exportBackup())
      .slice(0, -1)
      .map(([table, row]): Entry => (table === "dashboards" ? [table, { ...row, tags: '["old"]' }] : [table, row]));
    const olderFile = pack([...data, ["schema_migrations", { version: "1" }], ["schema_migrations", { version: "2" }]]);

    const result = await restore(olderFile);

    expect(await dump()).toEqual(before);
    expect(result.ignored).toEqual({ tables: { schema_migrations: 2 }, columns: { dashboards: ["tags"] } });
  });

  it("marks a restore as verified only when the file carries a manifest", async () => {
    const entries = entriesOf(await exportBackup());
    expect((await restore(pack(entries))).verified).toBe(true);
    expect((await restore(pack(entries.slice(0, -1)))).verified).toBe(false);
  });

  it("refuses a line larger than the limit and changes nothing", async () => {
    const before = await dump();
    const huge = pack([["dashboards", { id: "huge", name: "x".repeat(MAX_LINE_CHARS + 1) }]]);
    await expect(restore(huge)).rejects.toThrow(/too large/);
    expect(await dump()).toEqual(before);
  });

  it("refuses a backup that would leave no active admin, and changes nothing", async () => {
    const before = await dump();
    await expect(restore(pack([]))).rejects.toThrow(/no active admin/);
    await expect(restore(pack([["old_table", { a: 1 }]]))).rejects.toThrow(/no active admin/);
    expect(await dump()).toEqual(before);
  });

  it("never exports schema_migrations, even when the database has one", async () => {
    await statement("CREATE TABLE schema_migrations (version TEXT)").run();
    try {
      await statement("INSERT INTO schema_migrations (version) VALUES (?)").run("1");
      expect(await listBackupTables()).not.toContain("schema_migrations");
      const entries = entriesOf(await exportBackup());
      expect(entries.some(([table]) => table === "schema_migrations")).toBe(false);
      expect(entries.at(-1)![1]).not.toHaveProperty("schema_migrations");
    } finally {
      await statement("DROP TABLE schema_migrations").run();
    }
  });

  describe("refuses to restore a damaged backup, and changes nothing", () => {
    async function validBackup() {
      const entries = entriesOf(await exportBackup());
      return { data: entries.slice(0, -1), manifest: entries.at(-1)! };
    }

    const cases: [string, (parts: Awaited<ReturnType<typeof validBackup>>) => Buffer, RegExp][] = [
      [
        "a row with no columns this version has",
        ({ data, manifest }) => pack([...data, ["dashboards", { old_column: "x" }], manifest]),
        /no columns that exist/,
      ],
      ["a row count that disagrees with the manifest", ({ data, manifest }) => pack([...data.slice(0, -1), manifest]), /manifest expects/],
      ["data after the manifest", ({ data, manifest }) => pack([...data, manifest, data[0]]), /after the manifest/],
      [
        "a row whose parent is missing",
        ({ data, manifest }) =>
          pack([
            ["dashboard_tags", { dashboard_id: "no-such-dashboard", tag_id: 1 }],
            ...data,
            ["$manifest", { ...manifest[1], dashboard_tags: Number(manifest[1].dashboard_tags) + 1 }],
          ]),
        /Restore failed on table "dashboard_tags"/,
      ],
      ["a line that isn't an entry", ({ data, manifest }) => pack([...data, "not an entry", manifest]), /not a valid/],
    ];

    async function diverge(): Promise<void> {
      const owner = (await auth.getUserByEmail("owner@corp.com"))!;
      await dashboard.addDashboard({ name: `Diverged ${v7()}`, ownerId: owner.id });
    }

    it.each(cases)("%s", async (_name, build, message) => {
      const parts = await validBackup();
      await diverge();
      const before = await dump();
      await expect(restore(build(parts))).rejects.toThrow(message);
      expect(await dump()).toEqual(before);
    });

    it("a truncated file", async () => {
      const whole = await exportBackup();
      await diverge();
      const before = await dump();
      await expect(restore(whole.subarray(0, Math.floor(whole.length / 2)))).rejects.toThrow(/incomplete/);
      expect(await dump()).toEqual(before);
    });

    it("input that is not gzip", async () => {
      await diverge();
      const before = await dump();
      await expect(restore(Buffer.from("plain text\n"))).rejects.toThrow(/gzip/);
      expect(await dump()).toEqual(before);
    });
  });

  it("exports a consistent snapshot while rows are being written", async () => {
    const owner = (await auth.getUserByEmail("owner@corp.com"))!;
    const exporting = exportBackup();
    for (let i = 0; i < 20; i++) await dashboard.addDashboard({ name: `Concurrent ${i}`, ownerId: owner.id });
    const entries = entriesOf(await exporting);
    const manifest = entries.at(-1)![1];
    const ids = entries.filter(([table]) => table === "dashboards").map(([, row]) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(manifest.dashboards);
  });
});
