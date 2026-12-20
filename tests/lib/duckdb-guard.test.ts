import { describe, it, expect, beforeAll } from "vitest";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { assertServerQueryAllowed, collectReferences } from "@/lib/federation/duckdb-guard";
import { quote } from "@/lib/database/query";

let db: DuckDBConnection;

beforeAll(async () => {
  db = await (await DuckDBInstance.create(":memory:")).connect();
});

async function refs(sql: string) {
  const r = await db.runAndReadAll(`SELECT json_serialize_sql(${quote(sql, "duckdb")}) AS ast`);
  return collectReferences(JSON.parse(String(r.getRowObjects()[0]?.ast)));
}

const SERVER = ["memory", "system", "temp", "orders_service", "support_service", "billing"];

async function check(sql: string, connections = ["orders_service", "support_service"]) {
  assertServerQueryAllowed(await refs(sql), connections, SERVER);
}

describe("collectReferences", () => {
  it("finds catalogs, schemas, CTE names and functions anywhere in the query", async () => {
    const r = await refs(
      "WITH o AS (SELECT 1) SELECT getenv('HOME') FROM billing.public.invoices JOIN crm.x ON true, o WHERE 1 IN (SELECT id FROM other.public.z)",
    );
    expect(r.tables).toEqual(
      expect.arrayContaining([
        { catalog: "billing", schema: "public", table: "invoices" },
        { catalog: "", schema: "crm", table: "x" },
        { catalog: "", schema: "", table: "o" },
        { catalog: "other", schema: "public", table: "z" },
      ]),
    );
    expect(r.functions).toContain("getenv");
  });
});

describe("assertServerQueryAllowed", () => {
  it("allows queries over the selected connections, CTEs and harmless table functions", async () => {
    await expect(
      check(
        "WITH o AS (SELECT * FROM orders_service.public.orders) SELECT * FROM o JOIN support_service.support_service.tickets t USING (customer_id), range(3)",
      ),
    ).resolves.toBeUndefined();
    await expect(check("SELECT * FROM public.orders", ["orders_service"])).resolves.toBeUndefined();
  });

  it("rejects other attached connections, by catalog or by two-part name", async () => {
    await expect(check("SELECT * FROM billing.public.invoices")).rejects.toThrow(/"billing" is not one of this query's connections/);
    await expect(check("SELECT * FROM billing.invoices")).rejects.toThrow(/"billing"/);
    await expect(check("SELECT * FROM orders_service.public.orders WHERE id IN (SELECT id FROM BILLING.public.x)")).rejects.toThrow(
      /BILLING/,
    );
    await expect(check("SELECT * FROM memory.main.t")).rejects.toThrow(/"memory"/);
  });

  it("rejects file, environment and remote-access functions", async () => {
    await expect(check("SELECT * FROM read_text('/etc/passwd')")).rejects.toThrow(/read_text\(\)/);
    await expect(check("SELECT * FROM read_csv('/tmp/x.csv')")).rejects.toThrow(/read_csv\(\)/);
    await expect(check("SELECT getenv('HOME')")).rejects.toThrow(/getenv\(\)/);
    await expect(check("SELECT * FROM glob('/*')")).rejects.toThrow(/glob\(\)/);
    await expect(check("SELECT * FROM postgres_query('x', 'select 1')")).rejects.toThrow(/postgres_query\(\)/);
    await expect(check("SELECT * FROM postgres_scan('dsn', 'public', 't')")).rejects.toThrow(/postgres_scan\(\)/);
    await expect(check("SELECT * FROM duckdb_secrets()")).rejects.toThrow(/duckdb_secrets\(\)/);
  });
});
