import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-audit-filters-")), "meta.sqlite");
process.env.LIZARD_AUDIT_PRUNE_EVERY_N_WRITES = "0";
// Exercise the batched path — listAudit has to flush before reading, or the
// log would omit whatever just happened.
process.env.LIZARD_AUDIT_BATCH_SIZE = "50";
// One test registers a connection to check the id→name join, and storing one
// encrypts its password — there is no keyless mode.
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
type AuditRow = ReturnType<typeof store.listAudit>[number];

function sqls(rows: AuditRow[]): string[] {
  return rows.map((r) => r.sql as string).sort();
}

describe("audit filters", () => {
  beforeAll(() => store.initMetadataDb());

  beforeEach(() => {
    store.getMetaDb().exec("DELETE FROM audit_log");
    store.logAudit({ actor: "u-ana", action: "query", sql: "a1", connections: ["c-prod"] });
    store.logAudit({ actor: "u-ana", action: "update", sql: "a2", connections: ["c-prod"] });
    store.logAudit({ actor: "u-bob", action: "query", sql: "b1", connections: ["c-billing"] });
    store.logAudit({ actor: "u-bob", action: "query", sql: "b2", connections: ["c-prod", "c-billing"] });
    store.logAudit({ actor: "u-bob", action: "delete", sql: "b3", connections: ["c-billing"], error: "denied" });
  });

  it("returns everything with no filters", () => {
    expect(store.listAudit(50)).toHaveLength(5);
  });

  it("filters by actor id, exactly", () => {
    expect(sqls(store.listAudit(50, 0, { actor: "u-ana" }))).toEqual(["a1", "a2"]);
    expect(sqls(store.listAudit(50, 0, { actor: "u-bob" }))).toEqual(["b1", "b2", "b3"]);
    // Whole-value match: a prefix of an id must not widen the result.
    expect(sqls(store.listAudit(50, 0, { actor: "u-" }))).toEqual([]);
  });

  it("filters by exact action", () => {
    expect(sqls(store.listAudit(50, 0, { action: "query" }))).toEqual(["a1", "b1", "b2"]);
    expect(sqls(store.listAudit(50, 0, { action: "delete" }))).toEqual(["b3"]);
  });

  it("filters by connection, including multi-connection entries", () => {
    expect(sqls(store.listAudit(50, 0, { connection: "c-prod" }))).toEqual(["a1", "a2", "b2"]);
    expect(sqls(store.listAudit(50, 0, { connection: "c-billing" }))).toEqual(["b1", "b2", "b3"]);
  });

  it("does not match a connection id that another id merely contains", () => {
    // Matching the quoted JSON element, not a bare substring: "c-prod" must not
    // pull in "c-prod-replica".
    store.logAudit({ action: "query", sql: "c1", connections: ["c-prod-replica"] });
    expect(sqls(store.listAudit(50, 0, { connection: "c-prod" }))).toEqual(["a1", "a2", "b2"]);
    expect(sqls(store.listAudit(50, 0, { connection: "c-prod-replica" }))).toEqual(["c1"]);
  });

  it("does not treat filter text as a pattern", () => {
    // Now that the column holds an id the filter is an exact match, so LIKE
    // metacharacters carry no special meaning that could widen a search.
    store.logAudit({ actor: "svc_bot", action: "query", sql: "d1", connections: ["c-prod"] });
    store.logAudit({ actor: "svcXbot", action: "query", sql: "d2", connections: ["c-prod"] });
    expect(sqls(store.listAudit(50, 0, { actor: "svc_bot" }))).toEqual(["d1"]);
    expect(sqls(store.listAudit(50, 0, { actor: "%" }))).toEqual([]);
  });

  it("resolves connection ids to names in the query itself", () => {
    // The row carries its own labels — the client holds neither the registry
    // nor a lookup map (see listAudit's json_each join).
    const conn = store.addConnection({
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
    store.logAudit({ action: "query", sql: "named", connections: [conn.id, "c-deleted"] });

    const [row] = store.listAudit(50).filter((r) => r.sql === "named");
    // A connection that no longer exists keeps its id rather than vanishing —
    // an audit entry must not lose what it touched.
    expect(JSON.parse(row.connection_names as string)).toEqual(["billing-db", "c-deleted"]);

    store.deleteConnection(conn.id);
    // And once it's gone, the entry falls back to the id for that one too.
    const [after] = store.listAudit(50).filter((r) => r.sql === "named");
    expect(JSON.parse(after.connection_names as string)).toEqual([conn.id, "c-deleted"]);
  });

  it("returns an empty name list for an entry with no connections", () => {
    store.logAudit({ action: "query", sql: "no-conns" });
    const [row] = store.listAudit(50).filter((r) => r.sql === "no-conns");
    expect(JSON.parse(row.connection_names as string)).toEqual([]);
  });

  it("filters to errors only", () => {
    expect(sqls(store.listAudit(50, 0, { errorsOnly: true }))).toEqual(["b3"]);
  });

  it("reads back entries still sitting in the write buffer", () => {
    // 5 entries seeded, batch size 50 — nothing has been committed yet, so
    // without the flush inside listAudit the log would look empty.
    store.logAudit({ actor: "u-new", action: "create", sql: "fresh" });
    expect(sqls(store.listAudit(50, 0, { actor: "u-new" }))).toEqual(["fresh"]);
  });

  it("records the acting user on writes rather than defaulting to admin", () => {
    // Regression: CRUD writes passed no actor at all, so every create/update/
    // delete/import was attributed to the literal string "admin".
    store.logAudit({ actor: "u-real", action: "create", sql: "z1" });
    expect(store.listAudit(1, 0, { action: "create" })[0].actor).toBe("u-real");
  });

  it("attributes an unauthenticated action to the system, not to a user", () => {
    store.logAudit({ action: "query", sql: "sys1" });
    expect(store.listAudit(50, 0, { actor: "system" }).map((r) => r.sql)).toEqual(["sys1"]);
  });

  it("combines filters with AND", () => {
    expect(sqls(store.listAudit(50, 0, { actor: "u-bob", action: "query" }))).toEqual(["b1", "b2"]);
    expect(sqls(store.listAudit(50, 0, { actor: "u-bob", connection: "c-prod" }))).toEqual(["b2"]);
    expect(sqls(store.listAudit(50, 0, { actor: "u-ana", errorsOnly: true }))).toEqual([]);
  });

  it("filters by created_at date range", () => {
    store.logAudit({ actor: "u-old", action: "query", sql: "old1" });
    store.logAudit({ actor: "u-mid", action: "query", sql: "mid1" });
    store.logAudit({ actor: "u-new", action: "query", sql: "new1" });
    store.flushAudit();
    const db = store.getMetaDb();
    db.prepare("UPDATE audit_log SET created_at = ? WHERE sql = ?").run("2020-01-01 10:00:00", "old1");
    db.prepare("UPDATE audit_log SET created_at = ? WHERE sql = ?").run("2020-06-15 10:00:00", "mid1");
    db.prepare("UPDATE audit_log SET created_at = ? WHERE sql = ?").run("2021-01-01 10:00:00", "new1");

    // Paired with a bound on the other end so the beforeEach's now()-dated
    // baseline rows (an open-ended "from" would otherwise still include)
    // stay out of range.
    expect(sqls(store.listAudit(50, 0, { from: "2020-06-01", to: "2021-12-31" }))).toEqual(["mid1", "new1"]);
    expect(sqls(store.listAudit(50, 0, { from: "2019-01-01", to: "2020-06-30" }))).toEqual(["mid1", "old1"]);
    expect(sqls(store.listAudit(50, 0, { from: "2020-06-01", to: "2020-06-30" }))).toEqual(["mid1"]);
    // A bare date is the whole-day shorthand (see lib/day-bounds.ts) — the
    // 10:00 entry on the 15th must still fall inside "from 15th to 15th".
    expect(sqls(store.listAudit(50, 0, { from: "2020-06-15", to: "2020-06-15" }))).toEqual(["mid1"]);
  });

  it("paginates within a filter", () => {
    const page0 = store.listAudit(2, 0, { actor: "u-bob" });
    const page1 = store.listAudit(2, 2, { actor: "u-bob" });
    expect(page0).toHaveLength(2);
    expect(page1).toHaveLength(1);
    // Newest-first and non-overlapping.
    expect(sqls(page0)).toEqual(["b2", "b3"]);
    expect(sqls(page1)).toEqual(["b1"]);
  });
});
