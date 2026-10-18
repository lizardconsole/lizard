import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DuckDBInstance } from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ColumnOverride, ConnectionConfig } from "@/lib/types";

const metadata = vi.hoisted(() => ({
  overrides: [] as ColumnOverride[],
  overrideListeners: [] as ((connectionId: string) => void)[],
}));

vi.mock("@/lib/metadata/store", () => ({
  onConnectionChange() {},
  onColumnOverrideChange(listener: (connectionId: string) => void) {
    metadata.overrideListeners.push(listener);
  },
  async listColumnOverridesForConnection(connectionId: string) {
    return metadata.overrides.filter((o) => o.connectionId === connectionId);
  },
}));

vi.mock("@/lib/introspect/catalog", () => ({ invalidateCatalog() {} }));

const cacheRoot = await mkdtemp(path.join(tmpdir(), "lizard-duckdb-cache-"));
process.env.LIZARD_CACHE_URL = `sqlite://${path.join(cacheRoot, "cache.sqlite")}`;

const { introspectFile } = await import("@/app/api/database/duckdb/introspect");
const { DuckdbFileClient } = await import("@/app/api/database/duckdb/client");
const { closePools } = await import("@/app/api/database/duckdb/pool");

let root: string;

function fileConnection(id: string, key: string, database: string): ConnectionConfig {
  return {
    id,
    name: `file_${id}`,
    label: database,
    engine: "duckdb",
    host: key,
    port: 0,
    database,
    readUser: "",
    readPassword: "",
    writeUser: null,
    writePassword: null,
    ssl: false,
    allowedSchemas: null,
    options: null,
    disabled: false,
    readOnly: true,
    tags: [],
    description: null,
    createdAt: new Date().toISOString(),
  };
}

function widgetOverride(connectionId: string, schema: string, table: string, column: string, widget: string): ColumnOverride {
  return {
    id: `${table}.${column}`,
    connectionId,
    schema,
    table,
    column,
    label: null,
    widget,
    hidden: false,
    hiddenInGrid: false,
    showOnCard: false,
    readonly: false,
    redacted: false,
    sortOrder: null,
    help: null,
    options: null,
    extra: { virtual: false },
  };
}

async function changeOverrides(connectionId: string, overrides: ColumnOverride[]) {
  metadata.overrides = overrides;
  for (const listener of metadata.overrideListeners) listener(connectionId);
  await vi.waitFor(async () => {
    const catalog = await introspectFile(fileConnection("xlsx", "xlsx/book.xlsx", "Book.xlsx"));
    const sheet = catalog.schemas[0]!.tables.find((t) => t.name === "Sheet 1");
    expect(sheet?.columns.find((c) => c.name === "joined")?.udtName).toBe(overrides.length > 0 ? "date" : "text");
  });
}

function query(conn: ConnectionConfig, sql: string, params?: unknown[]) {
  return new DuckdbFileClient(conn).query(sql, params, { signal: new AbortController().signal });
}

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "lizard-duckdb-file-"));
  process.env.LIZARD_STORAGE_URL = pathToFileURL(root).href;
  await mkdir(path.join(root, "xlsx"));
  await mkdir(path.join(root, "csv"));
  await writeFile(path.join(root, "csv", "people.csv"), "id,name,joined\n1,Ann,2024-01-02\n2,Bob,2024-03-04\n");

  const db = await DuckDBInstance.create(":memory:");
  const session = await db.connect();
  await session.run("INSTALL excel; LOAD excel;");
  const workbook = path.join(root, "xlsx", "book.xlsx");
  await session.run(
    `COPY (SELECT 1 AS id, 'Ann' AS name, DATE '2024-01-02' AS joined UNION ALL SELECT 2, 'Bob', DATE '2024-03-04') TO '${workbook}' (FORMAT xlsx, HEADER true, SHEET 'Sheet 1')`,
  );
  session.disconnectSync();
  db.closeSync();
});

afterAll(async () => {
  closePools("xlsx");
  closePools("csv");
  await rm(root, { recursive: true, force: true });
  await rm(cacheRoot, { recursive: true, force: true });
});

describe("duckdb file connections", () => {
  it("introspects every xlsx sheet as a table with varchar columns", async () => {
    const conn = fileConnection("xlsx", "xlsx/book.xlsx", "Book.xlsx");
    const catalog = await introspectFile(conn);
    expect(catalog.schemas).toHaveLength(1);
    expect(catalog.schemas[0]!.name).toBe("Book.xlsx");
    const sheet = catalog.schemas[0]!.tables.find((t) => t.name === "Sheet 1");
    expect(sheet?.columns.map((c) => [c.name, c.dataType])).toEqual([
      ["id", "VARCHAR"],
      ["name", "VARCHAR"],
      ["joined", "VARCHAR"],
    ]);
    expect(sheet?.rowEstimate).toBe(2);
  });

  it("selects a sheet by its quoted name", async () => {
    const conn = fileConnection("xlsx", "xlsx/book.xlsx", "Book.xlsx");
    const res = await query(conn, `select * from "Sheet 1"`);
    expect(res.rows).toHaveLength(2);
    expect(res.fields.map((f) => f.name)).toEqual(["id", "name", "joined"]);
  });

  it("casts xlsx columns that have a typed widget, converting excel serial dates", async () => {
    const conn = fileConnection("xlsx", "xlsx/book.xlsx", "Book.xlsx");
    await changeOverrides("xlsx", [
      widgetOverride("xlsx", "Book.xlsx", "Sheet 1", "id", "number"),
      widgetOverride("xlsx", "Book.xlsx", "Sheet 1", "joined", "date"),
    ]);
    const res = await query(conn, `SELECT id, joined FROM "Sheet 1" ORDER BY id`);
    expect(res.rows).toEqual([
      { id: 1, joined: "2024-01-02" },
      { id: 2, joined: "2024-03-04" },
    ]);

    await changeOverrides("xlsx", []);
    const reverted = await query(conn, `SELECT typeof(joined) AS t FROM "Sheet 1" LIMIT 1`);
    expect(reverted.rows).toEqual([{ t: "VARCHAR" }]);
  });

  it("introspects a csv as a single table named after the file, which survives a connection rename", async () => {
    const conn = fileConnection("csv", "csv/people.csv", "people.csv");
    const catalog = await introspectFile(conn);
    const [table] = catalog.schemas[0]!.tables;
    expect(table?.name).toBe("people");
    expect(table?.columns.find((c) => c.name === "joined")?.udtName).toBe("date");

    closePools("csv");
    const renamed = { ...conn, name: "renamed_people" };
    const after = await introspectFile(renamed);
    expect(after.schemas[0]!.tables.map((t) => t.name)).toEqual(["people"]);
    closePools("csv");
  });

  it("lets a running query finish when its pool is closed underneath it", async () => {
    const conn = fileConnection("csv", "csv/people.csv", "people.csv");
    const running = query(conn, "SELECT sum(i * i) AS total FROM range(150000000) t(i)");
    await new Promise((resolve) => setTimeout(resolve, 30));
    closePools("csv");
    await expect(running).resolves.toMatchObject({ rowCount: 1 });
    await expect(query(conn, "SELECT count(*) AS n FROM people")).resolves.toMatchObject({ rows: [{ n: "2" }] });
  });

  it("stores the materialized file in the configured cache directory", async () => {
    const { readdir } = await import("node:fs/promises");
    const files = await readdir(path.join(cacheRoot, "duckdb"));
    expect(files.some((name) => name.startsWith("csv-") && name.endsWith(".duckdb"))).toBe(true);
  });

  it("queries sheets with unqualified names and positional params", async () => {
    const conn = fileConnection("xlsx", "xlsx/book.xlsx", "Book.xlsx");
    const res = await query(conn, `SELECT name FROM "Sheet 1" WHERE CAST(name AS VARCHAR) ILIKE $1 ESCAPE '\\'`, ["%an%"]);
    expect(res.rows).toEqual([{ name: "Ann" }]);
  });

  it("blocks reading other files from user SQL", async () => {
    const conn = fileConnection("csv", "csv/people.csv", "people.csv");
    await expect(query(conn, "SELECT * FROM read_csv('/etc/hosts')")).rejects.toThrow(/disabled by configuration/);
    await expect(query(conn, "SET enable_external_access=true")).rejects.toThrow(/locked/);
  });
});
