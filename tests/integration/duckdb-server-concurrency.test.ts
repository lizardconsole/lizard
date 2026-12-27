import { describe, it, expect } from "vitest";

const SERVER_URL = process.env.LIZARD_TEST_DUCKDB_URL;

if (SERVER_URL) process.env.LIZARD_DUCKDB_URL = SERVER_URL;

const { DUCKDB_TARGET, openServerSession } = await import("@/lib/federation/duckdb-runtime");

const SLOW_SQL = "SELECT count(*)::INTEGER AS n FROM range(200000000) t(i) WHERE i % 7 = 3";

async function runOnServer(sql: string): Promise<unknown> {
  if (DUCKDB_TARGET.kind !== "server") throw new Error("not a server target");
  using session = await openServerSession(DUCKDB_TARGET, new AbortController().signal);
  const reader = await session.conn.runAndReadAll(sql);
  return reader.getRowObjectsJson()[0];
}

async function timeZoneAfterSetting(zone: string): Promise<unknown> {
  if (DUCKDB_TARGET.kind !== "server") throw new Error("not a server target");
  using session = await openServerSession(DUCKDB_TARGET, new AbortController().signal);
  await session.conn.run(`SET SESSION TimeZone = '${zone}'`);
  await session.conn.runAndReadAll(SLOW_SQL);
  const reader = await session.conn.runAndReadAll("SELECT current_setting('TimeZone') AS tz");
  return reader.getRowObjectsJson()[0];
}

describe.skipIf(!SERVER_URL)("concurrent sessions on a remote DuckDB server", () => {
  it("runs overlapping queries without one superseding another", async () => {
    const results = await Promise.all([runOnServer(SLOW_SQL), runOnServer(SLOW_SQL), runOnServer("SELECT 42 AS n"), runOnServer(SLOW_SQL)]);
    expect(results).toEqual([{ n: 28571429 }, { n: 28571429 }, { n: 42 }, { n: 28571429 }]);
  }, 120_000);

  it("runs the next query normally after one is cancelled", async () => {
    if (DUCKDB_TARGET.kind !== "server") throw new Error("not a server target");
    for (let i = 0; i < 20; i++) {
      await (async () => {
        using session = await openServerSession(DUCKDB_TARGET, new AbortController().signal);
        const cancel = new AbortController();
        const running = session.bounded(session.conn.runAndReadAll(SLOW_SQL), { signal: cancel.signal, message: "timed out" });
        cancel.abort();
        await running.catch(() => {});
      })();
      expect(await runOnServer("SELECT 42 AS n")).toEqual({ n: 42 });
    }
  }, 120_000);

  it("keeps session settings to the query that set them", async () => {
    const zones = await Promise.all([timeZoneAfterSetting("Asia/Kolkata"), timeZoneAfterSetting("UTC")]);
    expect(zones).toEqual([{ tz: "Asia/Kolkata" }, { tz: "UTC" }]);
  }, 120_000);
});
