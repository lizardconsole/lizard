import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("audit-filters");
process.env.LIZARD_AUDIT_PRUNE_EVERY_N_WRITES = "0";
process.env.LIZARD_AUDIT_BATCH_SIZE = "50";
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const audit = await import("@/lib/metadata/audit");
type AuditRow = Awaited<ReturnType<typeof audit.listAudit>>[number];

function sqls(rows: AuditRow[]): string[] {
  return rows.map((r) => r.sql as string).sort();
}

describe("audit filters", () => {
  beforeAll(async () => await store.initMetadataDb());

  beforeEach(async () => {
    await store.statement("DELETE FROM audit_log").run();
    audit.logAudit({ actor: "u-ana", action: "query", sql: "a1", connections: ["c-prod"] });
    audit.logAudit({ actor: "u-ana", action: "update", sql: "a2", connections: ["c-prod"] });
    audit.logAudit({ actor: "u-bob", action: "query", sql: "b1", connections: ["c-billing"] });
    audit.logAudit({ actor: "u-bob", action: "query", sql: "b2", connections: ["c-prod", "c-billing"] });
    audit.logAudit({ actor: "u-bob", action: "delete", sql: "b3", connections: ["c-billing"], error: "denied" });
  });

  it("returns everything with no filters", async () => {
    expect(await audit.listAudit(50)).toHaveLength(5);
  });

  it("filters by actor id, exactly", async () => {
    expect(sqls(await audit.listAudit(50, 0, { actor: "u-ana" }))).toEqual(["a1", "a2"]);
    expect(sqls(await audit.listAudit(50, 0, { actor: "u-bob" }))).toEqual(["b1", "b2", "b3"]);
    expect(sqls(await audit.listAudit(50, 0, { actor: "u-" }))).toEqual([]);
  });

  it("filters by exact action", async () => {
    expect(sqls(await audit.listAudit(50, 0, { action: "query" }))).toEqual(["a1", "b1", "b2"]);
    expect(sqls(await audit.listAudit(50, 0, { action: "delete" }))).toEqual(["b3"]);
  });

  it("filters by connection, including multi-connection entries", async () => {
    expect(sqls(await audit.listAudit(50, 0, { connection: "c-prod" }))).toEqual(["a1", "a2", "b2"]);
    expect(sqls(await audit.listAudit(50, 0, { connection: "c-billing" }))).toEqual(["b1", "b2", "b3"]);
  });

  it("does not match a connection id that another id merely contains", async () => {
    audit.logAudit({ action: "query", sql: "c1", connections: ["c-prod-replica"] });
    expect(sqls(await audit.listAudit(50, 0, { connection: "c-prod" }))).toEqual(["a1", "a2", "b2"]);
    expect(sqls(await audit.listAudit(50, 0, { connection: "c-prod-replica" }))).toEqual(["c1"]);
  });

  it("does not treat filter text as a pattern", async () => {
    audit.logAudit({ actor: "svc_bot", action: "query", sql: "d1", connections: ["c-prod"] });
    audit.logAudit({ actor: "svcXbot", action: "query", sql: "d2", connections: ["c-prod"] });
    expect(sqls(await audit.listAudit(50, 0, { actor: "svc_bot" }))).toEqual(["d1"]);
    expect(sqls(await audit.listAudit(50, 0, { actor: "%" }))).toEqual([]);
  });

  it("resolves connection ids to names in the query itself", async () => {
    const conn = await store.addConnection({
      name: "billing-db",
      engine: "postgres",
      host: "h",
      port: 5432,
      database: "d",
      readUser: "u",
      readPassword: "p",
      writeUser: null,
      writePassword: null,
      ssl: false,
      allowedSchemas: null,
      options: null,
      disabled: false,
    });
    audit.logAudit({ action: "query", sql: "named", connections: [conn.id, "c-deleted"] });

    const [row] = (await audit.listAudit(50)).filter((r) => r.sql === "named");
    expect(JSON.parse(row!.connection_names as string)).toEqual(["billing-db", "c-deleted"]);

    await store.deleteConnection(conn.id);
    const [after] = (await audit.listAudit(50)).filter((r) => r.sql === "named");
    expect(JSON.parse(after!.connection_names as string)).toEqual([conn.id, "c-deleted"]);
  });

  it("returns an empty name list for an entry with no connections", async () => {
    audit.logAudit({ action: "query", sql: "no-conns" });
    const [row] = (await audit.listAudit(50)).filter((r) => r.sql === "no-conns");
    expect(JSON.parse(row!.connection_names as string)).toEqual([]);
  });

  it("filters to errors only", async () => {
    expect(sqls(await audit.listAudit(50, 0, { errorsOnly: true }))).toEqual(["b3"]);
  });

  it("reads back entries still sitting in the write buffer", async () => {
    audit.logAudit({ actor: "u-new", action: "create", sql: "fresh" });
    expect(sqls(await audit.listAudit(50, 0, { actor: "u-new" }))).toEqual(["fresh"]);
  });

  it("records the acting user on writes rather than defaulting to admin", async () => {
    audit.logAudit({ actor: "u-real", action: "create", sql: "z1" });
    expect((await audit.listAudit(1, 0, { action: "create" }))[0]!.actor).toBe("u-real");
  });

  it("attributes an unauthenticated action to the system, not to a user", async () => {
    audit.logAudit({ action: "query", sql: "sys1" });
    expect((await audit.listAudit(50, 0, { actor: "system" })).map((r) => r.sql)).toEqual(["sys1"]);
  });

  it("combines filters with AND", async () => {
    expect(sqls(await audit.listAudit(50, 0, { actor: "u-bob", action: "query" }))).toEqual(["b1", "b2"]);
    expect(sqls(await audit.listAudit(50, 0, { actor: "u-bob", connection: "c-prod" }))).toEqual(["b2"]);
    expect(sqls(await audit.listAudit(50, 0, { actor: "u-ana", errorsOnly: true }))).toEqual([]);
  });

  it("filters by created_at date range", async () => {
    audit.logAudit({ actor: "u-old", action: "query", sql: "old1" });
    audit.logAudit({ actor: "u-mid", action: "query", sql: "mid1" });
    audit.logAudit({ actor: "u-new", action: "query", sql: "new1" });
    await audit.logAudit.flush();
    const setCreatedAt = store.statement("UPDATE audit_log SET created_at = ? WHERE sql = ?");
    await setCreatedAt.run("2020-01-01 10:00:00", "old1");
    await setCreatedAt.run("2020-06-15 10:00:00", "mid1");
    await setCreatedAt.run("2021-01-01 10:00:00", "new1");

    const between = (from: string, to: string) => audit.listAudit(50, 0, { from: `${from} 00:00:00`, to: `${to} 23:59:59` });
    expect(sqls(await between("2020-06-01", "2021-12-31"))).toEqual(["mid1", "new1"]);
    expect(sqls(await between("2019-01-01", "2020-06-30"))).toEqual(["mid1", "old1"]);
    expect(sqls(await between("2020-06-01", "2020-06-30"))).toEqual(["mid1"]);
    expect(sqls(await between("2020-06-15", "2020-06-15"))).toEqual(["mid1"]);
  });

  it("paginates within a filter", async () => {
    const page0 = await audit.listAudit(2, 0, { actor: "u-bob" });
    const page1 = await audit.listAudit(2, 2, { actor: "u-bob" });
    expect(page0).toHaveLength(2);
    expect(page1).toHaveLength(1);
    expect(sqls(page0)).toEqual(["b2", "b3"]);
    expect(sqls(page1)).toEqual(["b1"]);
  });
});
