// End-to-end core test against the docker-compose demo fleet.
// Requires: `docker compose up -d` (users-db on 54321, orders-db on 54322).
import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-test-")), "meta.sqlite");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const { initMetadataDb, addConnection, addVirtualFk } = await import("@/lib/metadata/store");
const { getCatalog } = await import("@/lib/introspect/catalog");
const { listRows, listGroupedRows, createRow, updateRow, deleteRow, getRow } = await import("@/app/api/data/crud");
const { runGuardedQuery } = await import("@/lib/execute");

// These take a required cancellation signal (see QueryOptions in crud.ts) —
// tests have no request to hang one off of, so a never-aborted one stands in.
const noAbort = { signal: new AbortController().signal };

beforeAll(() => {
  initMetadataDb();
  const users = addConnection({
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
  addVirtualFk({
    // stable connection ids, not names — see the VirtualFk type comment.
    fromConnection: orders.id,
    fromSchema: "public",
    fromTable: "orders",
    toConnection: users.id,
    toSchema: "public",
    toTable: "customers",
    pairs: [{ from: "customer_id", to: "id" }],
    constants: [],
    label: "customer",
    joinHint: null,
  });
});

describe("introspection", () => {
  it("builds a catalog across both connections and all schemas", async () => {
    // Named explicitly: getCatalog has no fleet-wide mode, by design.
    const catalog = await getCatalog({ scope: ["users_service", "orders_service"], refresh: true });
    expect(catalog.connections).toHaveLength(2);
    const users = catalog.connections.find((c) => c.connectionName === "users_service")!;
    expect(users.error).toBeUndefined();
    expect(users.schemas.map((s) => s.name).sort()).toEqual(["crm", "public"]);
    const customers = users.schemas.find((s) => s.name === "public")!.tables.find((t) => t.name === "customers")!;
    expect(customers.primaryKey).toEqual(["id"]);
    expect(customers.comment).toContain("signed up");
    const email = customers.columns.find((c) => c.name === "email")!;
    expect(email.nullable).toBe(false);

    const leads = users.schemas.find((s) => s.name === "crm")!.tables.find((t) => t.name === "leads")!;
    expect(leads.foreignKeys[0].referencedTable).toBe("customers");
    const source = leads.columns.find((c) => c.name === "source")!;
    expect(source.enumValues).toContain("referral");
    const statusCheck = leads.checkConstraints.find((c) => c.inColumn === "status");
    expect(statusCheck?.inValues).toContain("qualified");
  });
});

describe("CRUD", () => {
  it("lists with filters, sort, pagination and FK labels", async () => {
    const res = await listRows(
      {
        connection: "orders_service",
        schema: "public",
        table: "order_items",
        page: 0,
        pageSize: 10,
        sort: "id",
        sortDir: "asc",
      },
      noAbort,
    );
    expect(res.rows.length).toBe(10);
    expect(res.hasMore).toBe(true);
    // product_id FK labels resolved to product names
    expect(Object.keys(res.fkLabels)).toContain("product_id");

    const filtered = await listRows(
      {
        connection: "users_service",
        schema: "public",
        table: "customers",
        page: 0,
        pageSize: 50,
        filters: [{ column: "country", op: "eq", value: "DE" }],
      },
      noAbort,
    );
    expect(filtered.rows.length).toBeGreaterThan(0);
    expect(filtered.rows.every((r) => r.country === "DE")).toBe(true);
  });

  it("keeps the calendar's month bound AND'd even when the user's own filters are combined with OR", async () => {
    // total_cents >= 0 is true for every order, so an unguarded OR would let
    // it swallow the (otherwise all-excluding) date range below — the bug
    // this regression test is for.
    const alwaysTrueFilter = [{ column: "total_cents" as const, op: "gte" as const, value: 0 }];

    const impossibleMonth = await listGroupedRows(
      {
        connection: "orders_service",
        schema: "public",
        table: "orders",
        groupBy: "created_at",
        groupKind: "day",
        perGroup: 10,
        maxGroups: 10,
        filters: alwaysTrueFilter,
        combinator: "or",
        dateRange: { column: "created_at", gte: "2999-01-01 00:00:00", lt: "2999-02-01 00:00:00" },
      },
      noAbort,
    );
    expect(impossibleMonth.rows).toHaveLength(0);
    expect(Object.keys(impossibleMonth.groupCounts)).toHaveLength(0);

    // Sanity check: a date range that does cover the seeded data still
    // returns rows — the fix isn't just excluding everything unconditionally.
    const wideOpen = await listGroupedRows(
      {
        connection: "orders_service",
        schema: "public",
        table: "orders",
        groupBy: "created_at",
        groupKind: "day",
        perGroup: 10,
        maxGroups: 10,
        filters: alwaysTrueFilter,
        combinator: "or",
        dateRange: { column: "created_at", gte: "1970-01-01 00:00:00", lt: "2999-01-01 00:00:00" },
      },
      noAbort,
    );
    expect(wideOpen.rows.length).toBeGreaterThan(0);
  });

  it("narrows the SELECT to requested columns, keeping what the response needs", async () => {
    const all = await listRows(
      {
        connection: "orders_service",
        schema: "public",
        table: "order_items",
        page: 0,
        pageSize: 5,
      },
      noAbort,
    );
    expect(Object.keys(all.rows[0])).toContain("unit_price_cents");

    // Ask for one column that is neither the key nor an FK.
    const narrowed = await listRows(
      {
        connection: "orders_service",
        schema: "public",
        table: "order_items",
        page: 0,
        pageSize: 5,
        columns: ["qty"],
      },
      noAbort,
    );
    const returned = Object.keys(narrowed.rows[0]);
    expect(returned).toContain("qty");
    // The point of the exercise: what wasn't asked for isn't read.
    expect(returned).not.toContain("unit_price_cents");
    // The key comes back regardless — the grid needs it to open or delete a row.
    expect(returned).toContain("id");
    // And so does the FK column, or its labels could not be resolved.
    expect(returned).toContain("product_id");
    expect(Object.keys(narrowed.fkLabels)).toContain("product_id");
  });

  it("resolves cross-connection labels via virtual FKs", async () => {
    const res = await listRows(
      {
        connection: "orders_service",
        schema: "public",
        table: "orders",
        page: 0,
        pageSize: 5,
      },
      noAbort,
    );
    expect(Object.keys(res.fkLabels)).toContain("customer_id");
    const labels = res.fkLabels.customer_id;
    expect(Object.keys(labels).length).toBeGreaterThan(0);
  });

  it("create → read → update → delete round-trip with validation", async () => {
    const created = await createRow(
      "users_service",
      "public",
      "customers",
      {
        name: "Test Person",
        email: `lizard-test-${Date.now()}@example.com`,
        country: "NZ",
      },
      noAbort,
    );
    expect(created.id).toBeDefined();

    const { row } = await getRow("users_service", "public", "customers", { id: created.id }, noAbort);
    expect(row.name).toBe("Test Person");

    const updated = await updateRow(
      "users_service",
      "public",
      "customers",
      { id: created.id },
      { country: "AU" },
      noAbort,
    );
    expect(updated.country).toBe("AU");

    const del = await deleteRow("users_service", "public", "customers", { id: created.id }, noAbort);
    expect(del.deleted).toBe(1);
  });

  it("surfaces constraint violations as friendly errors", async () => {
    await expect(createRow("users_service", "public", "customers", { name: "No Email" }, noAbort)).rejects.toThrow(
      /required/i,
    );
    await expect(createRow("users_service", "crm", "leads", { status: "bogus" }, noAbort)).rejects.toThrow(
      /check constraint|invalid/i,
    );
  });
});

describe("guarded query execution", () => {
  it("runs a single-connection query read-only with row cap", async () => {
    const res = await runGuardedQuery(
      {
        target: "single",
        connections: ["users_service"],
        sql: "SELECT country, count(*) AS n FROM customers GROUP BY 1 ORDER BY n DESC",
        dialect: "postgres",
      },
      noAbort,
    );
    expect(res.rows.length).toBeGreaterThan(3);
    expect(res.connections).toEqual(["users_service"]);
  });

  it("blocks writes even if they somehow reach execution", async () => {
    const before = await runGuardedQuery(
      {
        target: "single",
        connections: ["users_service"],
        sql: "SELECT count(*) AS n FROM customers",
        dialect: "postgres",
      },
      noAbort,
    );
    await expect(
      runGuardedQuery(
        {
          target: "single",
          connections: ["users_service"],
          sql: "DELETE FROM customers",
          dialect: "postgres",
        },
        noAbort,
      ),
    ).rejects.toThrow();
    const after = await runGuardedQuery(
      {
        target: "single",
        connections: ["users_service"],
        sql: "SELECT count(*) AS n FROM customers",
        dialect: "postgres",
      },
      noAbort,
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it("federates a cross-database join through DuckDB", async () => {
    const res = await runGuardedQuery(
      {
        target: "federated",
        connections: ["users_service", "orders_service"],
        sql: `SELECT c.country, count(o.id) AS orders, sum(o.total_cents) AS revenue_cents
            FROM users_service.public.customers c
            JOIN orders_service.public.orders o ON o.customer_id = c.id
            GROUP BY c.country ORDER BY revenue_cents DESC`,
        dialect: "duckdb",
      },
      noAbort,
    );
    expect(res.rows.length).toBeGreaterThan(3);
    expect(res.connections).toEqual(["users_service", "orders_service"]);
    expect(Number(res.rows[0].revenue_cents)).toBeGreaterThan(0);
  }, 60_000);

  it("rejects unknown connections", async () => {
    await expect(
      runGuardedQuery({ target: "single", connections: ["nope"], sql: "SELECT 1", dialect: "postgres" }, noAbort),
    ).rejects.toThrow(/Unknown connection/);
  });
});
