// Cancellation against the docker-compose fleet (`npm run db:up`):
// users_service on 54321 (postgres), support_service on 33061 (mysql).
//
// This exists because the failure it guards is invisible to tsc and to the unit
// suite: cancel() used to drop the connection's socket, which (a) did not
// reliably stop the server-side query and (b) burned a pooled connection every
// time. Both are pool-accounting facts, so the assertions are about the pool's
// own counters, not just about the query rejecting.
import { describe, it, expect, beforeAll, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-cancel-")), "meta.sqlite");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const { initMetadataDb, addConnection } = await import("@/lib/metadata/store");
const { getPostgresClient, getPool } = await import("@/app/api/database/postgres/pool");
const { getMysqlClient, getMysqlPool } = await import("@/app/api/database/mysql/pool");
const { QueryCancelledError } = await import("@/app/api/database/pool/pools-helper");
import type { ConnectionConfig } from "@/lib/types";

let pg: ConnectionConfig;
let my: ConnectionConfig;
const noAbort = { signal: new AbortController().signal };

beforeAll(() => {
  initMetadataDb();
  pg = addConnection({
    name: "users_service",
    engine: "postgres",
    host: "localhost",
    port: 54321,
    database: "users_service",
    readUser: "lizard_read",
    readPassword: "lizard_read",
    writeUser: "lizard_write",
    writePassword: "lizard_write",
    ssl: false,
    allowedSchemas: null,
    options: null,
  });
  my = addConnection({
    name: "support_service",
    engine: "mysql",
    host: "localhost",
    port: 33061,
    database: "support_service",
    readUser: "lizard_read",
    readPassword: "lizard_read",
    writeUser: "lizard_write",
    writePassword: "lizard_write",
    ssl: false,
    allowedSchemas: null,
    options: null,
  });
});

describe("postgres cancellation", () => {
  it("cancels server-side and hands the connection back reusable", async () => {
    const pool = getPool(pg, "read");
    // Warm the pool so the counters below compare like with like — the first
    // acquire creates a physical connection and would move totalCount on its own.
    const warm = await getPostgresClient(pg, "read", "UTC", noAbort);
    await warm.query("SELECT 1", [], noAbort);
    warm.release();
    await vi.waitFor(() => expect(pool.idleCount).toBeGreaterThan(0));
    const idleBefore = pool.idleCount;
    const totalBefore = pool.totalCount;

    const ac = new AbortController();
    const client = await getPostgresClient(pg, "read", "UTC", noAbort);
    const startedAt = Date.now();
    // Comfortably under POSTGRES_READ_STATEMENT_TIMEOUT_MS (30s), so a pass
    // here means *we* cancelled it, not that the server's own cap rescued us.
    const pending = client.query("SELECT pg_sleep(20)", [], { signal: ac.signal });
    // Let it actually reach the backend before pulling the rug.
    await new Promise((r) => setTimeout(r, 250));
    ac.abort();

    // 57014 = query_canceled. This is the assertion that separates a real
    // pg_cancel_backend from the old socket drop, which produced a connection-
    // terminated error instead.
    await expect(pending).rejects.toMatchObject({ code: "57014" });
    expect(Date.now() - startedAt).toBeLessThan(10_000);

    client.release();
    // release() defers until the in-flight cancel lands, so the counters settle
    // a tick later.
    await vi.waitFor(() => expect(pool.idleCount).toBe(idleBefore));
    // The point of the rewrite: the connection survived. Under the destroyed-
    // socket cancel this dropped by one and the next request paid a full
    // TCP + auth + timezone-stamp reconnect.
    expect(pool.totalCount).toBe(totalBefore);

    // And it is genuinely usable, not just counted.
    const after = await getPostgresClient(pg, "read", "UTC", noAbort);
    const res = await after.query("SELECT 1 AS n", [], noAbort);
    expect(res.rows[0].n).toBe(1);
    after.release();
  }, 40_000);

  it("throws before issuing anything when the signal is already aborted", async () => {
    const pool = getPool(pg, "read");
    const client = await getPostgresClient(pg, "read", "UTC", noAbort);
    const totalBefore = pool.totalCount;
    try {
      await expect(client.query("SELECT 1", [], { signal: AbortSignal.abort() })).rejects.toBeInstanceOf(
        QueryCancelledError,
      );
      // The old code fired the abort handler and then ran the statement anyway,
      // on a connection it had just torn down.
      expect(pool.totalCount).toBe(totalBefore);
    } finally {
      client.release();
    }
    await vi.waitFor(() => expect(pool.totalCount).toBe(totalBefore));
  }, 20_000);

  it("survives release() being called after a cancel, without double-releasing", async () => {
    const pool = getPool(pg, "read");
    const warm = await getPostgresClient(pg, "read", "UTC", noAbort);
    await warm.query("SELECT 1", [], noAbort);
    warm.release();
    await vi.waitFor(() => expect(pool.idleCount).toBeGreaterThan(0));
    const idleBefore = pool.idleCount;

    const ac = new AbortController();
    const client = await getPostgresClient(pg, "read", "UTC", noAbort);
    const pending = client.query("SELECT pg_sleep(20)", [], { signal: ac.signal });
    await new Promise((r) => setTimeout(r, 250));
    ac.abort();
    await expect(pending).rejects.toBeTruthy();

    // Every call site releases in a finally; do it twice to prove the latch
    // holds. A double release corrupts pool accounting silently rather than
    // throwing, so idleCount is the only witness.
    client.release();
    client.release();
    await vi.waitFor(() => expect(pool.idleCount).toBe(idleBefore));
  }, 40_000);
});

describe("mysql cancellation", () => {
  it("kills the query and keeps the connection", async () => {
    const pool = getMysqlPool(my, "read");
    const warm = await getMysqlClient(my, "read", "UTC", noAbort);
    await warm.query("SELECT 1", [], noAbort);
    warm.release();
    const idleBefore = idleCount(pool);
    const ac = new AbortController();
    const client = await getMysqlClient(my, "read", "UTC", noAbort);
    const startedAt = Date.now();
    const pending = client.query(
      "SELECT COUNT(*) FROM information_schema.columns a, information_schema.columns b, information_schema.columns c",
      [],
      { signal: ac.signal },
    );
    await new Promise((r) => setTimeout(r, 250));
    ac.abort();

    await expect(pending).rejects.toBeTruthy();
    expect(Date.now() - startedAt).toBeLessThan(10_000);

    client.release();
    await vi.waitFor(() => expect(idleCount(pool)).toBe(idleBefore));

    const after = await getMysqlClient(my, "read", "UTC", noAbort);
    const res = await after.query("SELECT 1 AS n", [], noAbort);
    expect(Number(res.rows[0].n)).toBe(1);
    after.release();
  }, 40_000);
});

// mysql2's promise Pool wraps the core pool; the free-connection list is the
// only counter it exposes, and only on the inner object.
function idleCount(pool: ReturnType<typeof getMysqlPool>): number {
  return (pool as unknown as { pool: { _freeConnections: { length: number } } }).pool._freeConnections.length;
}
