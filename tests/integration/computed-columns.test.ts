// Computed virtual columns (postgres) against the docker-compose demo fleet.
// Requires: `docker compose up -d` (orders-db on 54322).
import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-computed-col-")), "meta.sqlite");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const { initMetadataDb, addConnection, setColumnOverride } = await import("@/lib/metadata/store");
const { listRows, getRow, resolveTable } = await import("@/app/api/data/crud");
const { getClient } = await import("@/app/api/database");
const { getDialect } = await import("@/app/api/database/registry");
const { assertSafeFragment } = await import("@/lib/guard/expr-guard");
const { GuardError } = await import("@/lib/guard/guard");

const noAbort = { signal: new AbortController().signal };
const EXPR = "(id * 2)";

let connectionId: string;

beforeAll(() => {
  initMetadataDb();
  const orders = addConnection({
    name: "orders_service",
    engine: "postgres",
    host: "localhost",
    port: 54322,
    database: "orders_service",
    readUser: "lizard_read",
    readPassword: "lizard_read",
    writeUser: "lizard_write",
    writePassword: "lizard_write",
    ssl: false,
    allowedSchemas: null,
    options: null,
  });
  connectionId = orders.id;
  setColumnOverride({
    connectionId,
    schema: "public",
    table: "orders",
    column: EXPR,
    label: "Doubled id",
    // Type inference for a virtual/computed column is widget-based (no
    // DB-probe type capture) — "number" is what makes the filter below cast
    // its bound value against a numeric type instead of the "text" default.
    widget: "number",
    hidden: false,
    hiddenInGrid: false,
    showOnCard: false,
    readonly: true,
    redacted: false,
    sortOrder: null,
    help: null,
    options: null,
    extra: { virtual: true },
  });
});

describe("computed virtual column (listRows)", () => {
  it("appears in rows, keyed by its own expression text, with the computed value", async () => {
    const res = await listRows(
      {
        connection: "orders_service",
        schema: "public",
        table: "orders",
        page: 0,
        pageSize: 5,
        sort: "id",
        sortDir: "asc",
      },
      noAbort,
    );
    expect(res.rows.length).toBeGreaterThan(0);
    for (const row of res.rows) {
      expect(row[EXPR]).toBe(Number(row.id) * 2);
    }
  });

  it("filters correctly against the computed value", async () => {
    const first = await listRows(
      {
        connection: "orders_service",
        schema: "public",
        table: "orders",
        page: 0,
        pageSize: 1,
        sort: "id",
        sortDir: "asc",
      },
      noAbort,
    );
    const targetId = Number(first.rows[0].id);
    const filtered = await listRows(
      {
        connection: "orders_service",
        schema: "public",
        table: "orders",
        page: 0,
        pageSize: 10,
        filters: [{ column: EXPR, op: "eq", value: targetId * 2 }],
      },
      noAbort,
    );
    expect(filtered.rows.length).toBe(1);
    expect(Number(filtered.rows[0].id)).toBe(targetId);
  });

  it("sorts by the computed value", async () => {
    const res = await listRows(
      {
        connection: "orders_service",
        schema: "public",
        table: "orders",
        page: 0,
        pageSize: 5,
        sort: EXPR,
        sortDir: "desc",
      },
      noAbort,
    );
    const values = res.rows.map((r) => Number(r[EXPR]));
    expect(values).toEqual([...values].sort((a, b) => b - a));
  });
});

describe("computed virtual column (getRow)", () => {
  // Regression: getRow used a bare `SELECT *`, which only expands to real
  // physical columns — a virtual/computed column has none, so it silently
  // came back missing on the record detail/edit page even though listRows
  // (a different, explicit-column-list code path) already had it right.
  it("carries the computed value, not null, on a single-row fetch", async () => {
    const first = await listRows(
      {
        connection: "orders_service",
        schema: "public",
        table: "orders",
        page: 0,
        pageSize: 1,
        sort: "id",
        sortDir: "asc",
      },
      noAbort,
    );
    const targetId = Number(first.rows[0].id);
    const { row } = await getRow("orders_service", "public", "orders", { id: targetId }, noAbort);
    expect(row[EXPR]).toBe(targetId * 2);
  });
});

describe("validate-computed-column's underlying probe", () => {
  it("accepts a valid expression against the real table", async () => {
    const { conn, table } = await resolveTable("orders_service", "public", "orders");
    const dialect = getDialect(conn.engine);
    const fqtn = `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(table.name)}`;
    const client = await getClient(conn, "read", "UTC", noAbort);
    try {
      await expect(
        client.query(
          `SELECT (${assertSafeFragment("CONCAT_WS(' ', 'order', id::text)")}) AS __check FROM ${fqtn} LIMIT 0`,
          undefined,
          noAbort,
        ),
      ).resolves.toBeTruthy();
    } finally {
      client.release();
    }
  });

  it("surfaces the database's own error for an invalid expression", async () => {
    const { conn, table } = await resolveTable("orders_service", "public", "orders");
    const dialect = getDialect(conn.engine);
    const fqtn = `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(table.name)}`;
    const client = await getClient(conn, "read", "UTC", noAbort);
    try {
      await expect(
        client.query(
          `SELECT (${assertSafeFragment("not_a_real_function(id)")}) AS __check FROM ${fqtn} LIMIT 0`,
          undefined,
          noAbort,
        ),
      ).rejects.toThrow(/function .* does not exist/i);
    } finally {
      client.release();
    }
  });

  it("rejects a stacked-statement attempt before it ever reaches the database", () => {
    expect(() => assertSafeFragment("1); DROP TABLE orders;--")).toThrow(GuardError);
  });
});
