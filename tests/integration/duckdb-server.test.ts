import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { DuckDBInstance } from "@duckdb/node-api";
import type { ConnectionConfig } from "@/lib/types";
import { NEVER_ABORTED } from "@/lib/timeout";
import { testMetadataUrl } from "../support/metadata-url";

const SERVER_URL = process.env.LIZARD_TEST_DUCKDB_URL;

process.env.LIZARD_METADATA_URL = await testMetadataUrl("duckdb_server");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";
if (SERVER_URL) process.env.LIZARD_DUCKDB_URL = SERVER_URL;

const { initMetadataDb, addConnection } = await import("@/lib/metadata/store");
const { runFederated } = await import("@/lib/federation/duckdb");
const { getClient } = await import("@/app/api/database");
const { DUCKDB_TARGET } = await import("@/lib/federation/duckdb-runtime");

let orders: ConnectionConfig;
let support: ConnectionConfig;
let events: ConnectionConfig;
const noAbort = () => new AbortController().signal;

const CROSS_DB_SQL = `
  SELECT o.n AS orders, t.n AS tickets
  FROM (SELECT count(*) AS n FROM orders_service.public.orders) o,
       (SELECT count(*) AS n FROM support_service.support_service.tickets) t`;

async function onServer(sql: string): Promise<Record<string, unknown>[]> {
  if (DUCKDB_TARGET.kind !== "server") return [];
  const client = await (await DuckDBInstance.create(":memory:")).connect();
  const ssl = DUCKDB_TARGET.ssl ? "" : ", DISABLE_SSL true";
  await client.run(`ATTACH '${DUCKDB_TARGET.uri}' AS probe (TOKEN '${DUCKDB_TARGET.token}'${ssl})`);
  await client.run("CONNECT probe");
  return (await client.runAndReadAll(sql)).getRowObjects();
}

async function serverDatabases(): Promise<string[]> {
  const rows = await onServer("SELECT database_name FROM duckdb_databases()");
  return rows.map((r) => String(r.database_name));
}

async function detachTestConnections(): Promise<void> {
  await onServer(
    "DETACH DATABASE IF EXISTS orders_service; DETACH DATABASE IF EXISTS support_service; DETACH DATABASE IF EXISTS events_service",
  );
}

describe.skipIf(!SERVER_URL)("federation on a remote DuckDB server", () => {
  beforeAll(async () => {
    await initMetadataDb();
    await detachTestConnections();
    await onServer("ATTACH ':memory:' AS orders_service");
    const base = { readUser: "lizard_read", readPassword: "lizard_read", writeUser: null, writePassword: null, ssl: false };
    orders = await addConnection({
      ...base,
      name: "orders_service",
      engine: "postgres",
      host: "localhost",
      port: 54322,
      database: "orders_service",
      allowedSchemas: null,
      options: null,
    });
    support = await addConnection({
      ...base,
      name: "support_service",
      engine: "mysql",
      host: "localhost",
      port: 33061,
      database: "support_service",
      allowedSchemas: null,
      options: null,
    });
    events = await addConnection({
      ...base,
      name: "events_service",
      engine: "mongo",
      host: "localhost",
      port: 27018,
      database: "events_service",
      allowedSchemas: null,
      options: null,
    });
  });

  afterAll(detachTestConnections);

  it("uses the server target", () => {
    expect(DUCKDB_TARGET.kind).toBe("server");
  });

  it("runs a cross-database query on the server and leaves the connections attached there", async () => {
    const result = await runFederated([orders, support], CROSS_DB_SQL, CROSS_DB_SQL, { signal: NEVER_ABORTED, timezone: "UTC" });
    expect(result.rowCount).toBe(1);
    expect(Number(result.rows[0]?.orders)).toBeGreaterThan(0);
    expect(Number(result.rows[0]?.tickets)).toBeGreaterThan(0);
    expect(await serverDatabases()).toEqual(expect.arrayContaining(["orders_service", "support_service"]));
  });

  it("reuses existing attachments on the next query", async () => {
    const result = await runFederated([orders, support], CROSS_DB_SQL, CROSS_DB_SQL, { signal: NEVER_ABORTED, timezone: "Asia/Kolkata" });
    expect(result.rowCount).toBe(1);
  });

  it("keeps the session timezone per query", async () => {
    const sql = "SELECT current_setting('TimeZone') AS tz";
    const kolkata = await runFederated([orders], sql, sql, { signal: NEVER_ABORTED, timezone: "Asia/Kolkata" });
    const utc = await runFederated([orders], sql, sql, { signal: NEVER_ABORTED, timezone: "UTC" });
    expect(kolkata.rows[0]?.tz).toBe("Asia/Kolkata");
    expect(utc.rows[0]?.tz).toBe("UTC");
  });

  it("runs MongoDB SQL client queries on the server", async () => {
    using client = await getClient(events, "read", "UTC", { signal: noAbort() });
    const res = await client.query("SELECT count(*) AS n FROM page_views", undefined, { signal: noAbort() });
    expect(Number(res.rows[0]?.n)).toBeGreaterThan(0);
    expect(await serverDatabases()).toContain("events_service");

    const again = await client.query("SELECT count(*) AS n FROM page_views", undefined, { signal: noAbort() });
    expect(again.rows[0]?.n).toEqual(res.rows[0]?.n);
  });

  it("sends bound parameters to the server instead of falling back locally", async () => {
    const sql =
      "SELECT $1::INTEGER + 1 AS v, $2::VARCHAR AS s, $3 IS NULL AS n, count(*) > 0 AS has_orders FROM orders_service.public.orders";
    const fed = await runFederated([orders], sql, sql, { signal: NEVER_ABORTED, timezone: "UTC", params: [41, "it's", null] });
    expect(fed.rows[0]).toMatchObject({ v: 42, s: "it's", n: true, has_orders: true });

    using client = await getClient(events, "read", "UTC", { signal: noAbort() });
    const mongo = await client.query("SELECT count(*) >= $1 AS ok FROM page_views", [1], { signal: noAbort() });
    expect(mongo.rows[0]?.ok).toBe(true);
  });

  it("replaced the stale orders_service attachment left by a previous process", async () => {
    const [row] = await onServer("SELECT type FROM duckdb_databases() WHERE database_name = 'orders_service'");
    expect(row?.type).toBe("postgres");
  });

  it("rejects a query that reaches a connection outside its scope, even though it is attached", async () => {
    expect(await serverDatabases()).toContain("support_service");
    const sql = "SELECT count(*) AS n FROM support_service.support_service.tickets";
    await expect(runFederated([orders], sql, sql, { signal: NEVER_ABORTED, timezone: "UTC" })).rejects.toThrow(
      /"support_service" is not one of this query's connections/,
    );

    using client = await getClient(events, "read", "UTC", { signal: noAbort() });
    await expect(client.query("SELECT count(*) FROM orders_service.public.orders", undefined, { signal: noAbort() })).rejects.toThrow(
      /"orders_service" is not one of this query's connections/,
    );
  });

  it("rejects file access on the server", async () => {
    const sql = "SELECT * FROM read_text('/etc/hosts')";
    await expect(runFederated([orders], sql, sql, { signal: NEVER_ABORTED, timezone: "UTC" })).rejects.toThrow(
      /read_text\(\) is not allowed/,
    );
  });
});
