import { it, expect } from "vitest";

process.env.LIZARD_DUCKDB_URL = "http://:probe-secret-token@127.0.0.1:59999";

it("refuses to start when the DuckDB server can't be reached, without leaking the token", async () => {
  const { verifyDuckDBServer } = await import("@/lib/federation/duckdb-runtime");
  const error = await verifyDuckDBServer().then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toMatch(/can't reach the DuckDB server or the token was rejected/);
  expect((error as Error).message).not.toContain("probe-secret-token");
}, 60_000);
